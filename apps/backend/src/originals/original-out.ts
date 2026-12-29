import { inspectPhoto, type OriginalFacts } from "@justus/core";
import { COPY_STALL_MS } from "../drive-copy.ts";
import { errText } from "../p2p-log.ts";
import { sharedOutStem } from "../photos/copy-out.ts";
import type { RangeStream } from "../ports/drive-store.ts";
import { isTimeout } from "../ports/drive-timeout.ts";
import type { Files, Paths } from "../ports/files.ts";
import { refuseThrown } from "../video/video-refusal.ts";
import { FILE_KINDS } from "./add-original.ts";
import type { AlbumOriginal } from "./originals.ts";
import { endingOfOther } from "./other-ending.ts";
import { readerOfFile } from "./read-bytes.ts";

export interface OriginalOutOptions {
  /** The folder of the share. A share that ended has none, and nothing is written then. */
  folder: string;
  /** Whether the disk has room for this many bytes. */
  hasRoom(bytes: number): boolean;
  /** Whether the person stopped the share. */
  isCancelled(): boolean;
  /** Takes the photo off the list of cleared ones, or a clear would take it away again. False when it cannot. */
  takeOffList(): boolean;
  /** It was not on this phone, and now it is, whole and good. */
  onFetched(): void;
  /** Writes the stream to the path and answers with the byte count. */
  writeFile(source: RangeStream, to: string): Promise<number>;
  digest(text: string): string;
  fs: Files;
  path: Pick<Paths, "join">;
}

export type OriginalOut =
  | { kind: "copied"; name: string }
  /** It was deleted since it was listed. */
  | { kind: "not-found" }
  | { kind: "no-room" }
  /** No phone or computer that has it can be reached, or it stopped arriving. */
  | { kind: "not-here" }
  /** The file is damaged, or not what its record says. */
  | { kind: "damaged" }
  | { kind: "failed"; reason: string };

/** Connected phones say at once which parts of a file they have. */
const HOLDER_ANSWER_MS = 2_000;

/**
 * One original as a file of its share, byte for byte, fetched while it is written when it is not here. It has a
 * passing name until it is whole and was looked at. What no phone can draw goes out too: another app may.
 */
export async function copyOriginalOut(
  photo: AlbumOriginal,
  options: OriginalOutOptions,
): Promise<OriginalOut> {
  try {
    return await writeOut(photo, options);
  } catch (thrown: unknown) {
    if (isTimeout(thrown)) return { kind: "not-here" };
    if (refuseThrown(thrown).code === "no-space") return { kind: "no-room" };
    return { kind: "failed", reason: errText(thrown) };
  }
}

async function writeOut(photo: AlbumOriginal, options: OriginalOutOptions): Promise<OriginalOut> {
  const { drive, facts } = photo;
  const { folder, hasRoom, fs, path } = options;
  const { bytes } = facts;
  const whole = await drive.wholeHere(photo.path, { bytes });
  // One that is fetched is stored on the drive too.
  if (!hasRoom(whole === "here" ? bytes : bytes * 2)) return { kind: "no-room" };
  if (whole === "notHere") {
    const said = await drive.heldByPeer?.(photo.path, { timeoutMs: HOLDER_ANSWER_MS });
    if (said === "no") return { kind: "not-here" };
  }
  // The wait above can be long, and a photo of a stopped share stays cleared.
  if (options.isCancelled()) return { kind: "failed", reason: "cancelled" };
  if (!options.takeOffList()) return { kind: "failed", reason: "being cleared" };

  // Not `download`: nothing stops that one, and a cancel destroys this stream.
  const range = { start: 0, end: Infinity, timeoutMs: COPY_STALL_MS };
  const read = await drive.readRange(photo.path, range);
  if (read.kind === "timedOut") return { kind: "not-here" };
  if (read.kind === "missing") return { kind: "not-found" };
  if (read.kind !== "open") return { kind: "damaged" };
  if (read.size !== bytes) {
    read.stream.destroy();
    return { kind: "damaged" };
  }
  const stem = stemOf(photo, options);
  const part = path.join(folder, `${stem}.part`);
  try {
    const written = await options.writeFile(read.stream, part);
    if (written !== bytes) throw new Error(`copy: ${written} of ${bytes} bytes`);
    const extension = await findExtension(part, { facts, fs });
    if (extension === undefined) return { kind: "damaged" };
    const name = `${stem}${extension}`;
    fs.renameSync(part, path.join(folder, name));
    if (whole !== "here") options.onFetched();
    return { kind: "copied", name };
  } finally {
    read.stream.destroy();
    fs.rmSync(part, { force: true });
  }
}

/** Two people's photos can have the same id, so the name says whose it is too. */
function stemOf(photo: AlbumOriginal, options: Pick<OriginalOutOptions, "digest">): string {
  const { drive, path, takenAt, addedAt } = photo;
  const id = options.digest(`${drive.key}:${path}`).slice(0, 12);
  return sharedOutStem(id, { metadata: { takenAt, addedAt } });
}

interface FindExtensionOptions {
  facts: OriginalFacts;
  fs: Files;
}

/**
 * The ending that the bytes ask for, or undefined when the file is not what its record says. A record of "other" can
 * be from a version that did not know the format yet. Rejects when the file could not be read.
 */
async function findExtension(
  path: string,
  options: FindExtensionOptions,
): Promise<string | undefined> {
  const { facts, fs } = options;
  const read = readerOfFile(fs, { path });
  const inspected = await inspectPhoto(read, { size: facts.bytes });
  if (!inspected.ok) {
    if (inspected.why === "unreadable") throw new Error("the photo could not be read");
    return undefined;
  }
  const { format } = inspected.facts;
  const isAsListed = facts.format === "other" || facts.format === format;
  if (!isAsListed) return undefined;
  return format === "other" ? endingOfOther(read) : FILE_KINDS[format].ext;
}

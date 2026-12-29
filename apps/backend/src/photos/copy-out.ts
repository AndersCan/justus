/**
 * Writes this phone's own photos and videos as plain files the phone's share sheet can give to
 * another app. Only a photo with a small copy goes: one without could be an original, with the
 * place it was taken still in it.
 */
import type { Drive, DriveEntry, RangeStream } from "../ports/drive-store.ts";
import type { Files, Paths } from "../ports/files.ts";
import { errText } from "../p2p-log";
import { refuseThrown } from "../video/video-refusal.ts";
import { findPhoto, idOf } from "./copy-own-photo.ts";
import { isBatchName } from "./share-batches.ts";

/** The longest wait for a next part of the file. An own photo is on this phone; one from the person's old phone can still have to come. */
export const OUT_WAIT_MS = 10_000;

export interface CopyOutOptions {
  /** This phone's own drive in the album, so another person's photo is never found. */
  from: Drive;
  id: string;
  /** Names the share. Its files are in `<dir>/<batch>/`. */
  batch: string;
  /** `<cacheDir>/shared-out`. */
  dir: string;
  /** Whether the disk has room for a file this big. */
  hasRoom: (bytes: number) => boolean;
  /** Writes the stream to the path and answers with the byte count. */
  writeFile: (source: RangeStream, to: string) => Promise<number>;
  fs: Pick<Files, "existsSync" | "mkdirSync" | "readdirSync" | "renameSync" | "rmSync">;
  path: Pick<Paths, "join">;
}

export type PhotoCopiedOut =
  | { kind: "copied"; name: string }
  | { kind: "not-found" }
  | { kind: "no-small-copy" }
  | { kind: "no-room" }
  | { kind: "failed"; reason: string };

/**
 * One photo as a file of its share. It is written under a passing name and renamed when it is whole.
 * The first file of a share clears the shares before it. Asked for twice, a photo is there once.
 */
export async function copyOwnPhotoOut(options: CopyOutOptions): Promise<PhotoCopiedOut> {
  const { from, id, batch, dir, fs, path } = options;
  let folder: string;
  // Before the first wait: a photo of a cancelled share, still on its way, then never clears this one.
  try {
    folder = openShareFolder({ batch, dir, fs, path });
  } catch (thrown: unknown) {
    return refusedCopy(thrown);
  }
  const entry = await findPhoto(from, { matches: (e) => idOf(e) === id });
  return entry ? copyEntryOut(entry, { ...options, folder }) : { kind: "not-found" };
}

type CopyEntryOptions = Pick<CopyOutOptions, "from" | "hasRoom" | "writeFile" | "fs" | "path"> & {
  /** The folder of the share, as `openShareFolder` gave it. */
  folder: string;
};

/** The same of a photo or video that was found already. */
export async function copyEntryOut(
  entry: DriveEntry,
  options: CopyEntryOptions,
): Promise<PhotoCopiedOut> {
  const { from, folder, hasRoom, writeFile, fs, path } = options;
  if (entry.metadata.thumb !== true) return { kind: "no-small-copy" };
  if (!hasRoom(entry.size)) return { kind: "no-room" };

  const read = await from.readRange(entry.path, {
    start: 0,
    end: Infinity,
    timeoutMs: OUT_WAIT_MS,
  });
  if (read.kind === "missing" || read.kind === "timedOut") {
    return { kind: "failed", reason: read.kind };
  }
  if (read.kind === "outside") return { kind: "failed", reason: "empty" };

  const name = sharedOutName(entry);
  const part = path.join(folder, `${name}.part`);
  try {
    const written = await writeFile(read.stream, part);
    if (written !== entry.size) {
      throw new Error(`copy: ${written} of ${entry.size} bytes`);
    }
    fs.renameSync(part, path.join(folder, name));
    return { kind: "copied", name };
  } catch (thrown: unknown) {
    read.stream.destroy();
    try {
      fs.rmSync(part, { force: true });
    } catch {
      // Nothing more to do: the next share clears the folder anyway.
    }
    return refusedCopy(thrown);
  }
}

type ShareFolderOptions = Pick<CopyOutOptions, "batch" | "dir"> & {
  fs: Pick<Files, "existsSync" | "mkdirSync" | "readdirSync" | "rmSync">;
  path: Pick<Paths, "join">;
};

/** The folder of a share. The first file of a share clears the shares before it. Throws when it cannot be made. */
export function openShareFolder(options: ShareFolderOptions): string {
  const { batch, dir, fs, path } = options;
  if (!isBatchName(batch)) throw new Error("bad batch");
  const folder = path.join(dir, batch);
  if (!fs.existsSync(folder)) {
    clearSharedOut(dir, { fs, path });
    fs.mkdirSync(folder, { recursive: true });
  }
  return folder;
}

/** What to answer when a copy threw. */
export function refusedCopy(thrown: unknown): PhotoCopiedOut {
  if (refuseThrown(thrown).code === "no-space") return { kind: "no-room" };
  return { kind: "failed", reason: errText(thrown) };
}

/**
 * The name another app sees, such as `justus-2024-07-01-120000-k3f9a2.jpg`: when it was taken, else
 * added, and the end of its id. Nothing a person typed is in it, and the phones refuse any other form.
 */
export function sharedOutName(entry: Pick<DriveEntry, "path" | "metadata">): string {
  const idPart =
    idOf({ ...entry, size: 0 })
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "")
      .slice(-6) || "photo";

  const fileName = entry.path.slice(entry.path.lastIndexOf("/") + 1);
  const dot = fileName.lastIndexOf(".");
  const extension = dot === -1 ? "" : fileName.slice(dot + 1).toLowerCase();
  const ext = ["jpg", "jpeg", "png", "gif", "webp", "heic", "mp4"].includes(extension)
    ? extension
    : "jpg";
  return `${sharedOutStem(idPart, entry)}.${ext}`;
}

/** The name without its ending. `idPart` is of small letters and digits. */
export function sharedOutStem(idPart: string, options: Pick<DriveEntry, "metadata">): string {
  const { takenAt, addedAt } = options.metadata;
  let stamp = typeof takenAt === "string" ? takenAt.slice(0, 19) : "";
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(stamp)) {
    const added =
      typeof addedAt === "number" && Number.isFinite(addedAt) ? new Date(addedAt) : undefined;
    stamp = added && !Number.isNaN(added.getTime()) ? added.toISOString().slice(0, 19) : "";
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(stamp)) {
    const date = stamp.slice(0, 10);
    const time = stamp.slice(11, 19).replace(/:/g, "");
    return `justus-${date}-${time}-${idPart}`;
  }
  return `justus-${idPart}`;
}

/** Removes the files of every share so far. What cannot be removed is left, and the rest still goes. */
export function clearSharedOut(
  dir: string,
  options: Pick<ShareFolderOptions, "fs" | "path">,
): void {
  const { fs, path } = options;
  try {
    if (!fs.existsSync(dir)) return;
    for (const name of fs.readdirSync(dir)) {
      try {
        fs.rmSync(path.join(dir, String(name)), { recursive: true, force: true });
      } catch {
        // Left in place; the other shares' files still go.
      }
    }
  } catch {
    // The folder cannot be read: nothing to clear, and this never throws.
  }
}

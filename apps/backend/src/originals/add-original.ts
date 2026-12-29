import {
  type InspectedPhoto,
  mayOpenFromOthers,
  type OriginalFacts,
  readTakenAt,
  RENDITION_EXT,
  TAKEN_AT_RE,
} from "@justus/core";
import { SPARE_BYTES } from "../albums/move-space.ts";
import { errText, type P2pLog } from "../p2p-log.ts";
import { DRIVE_PATH_PHOTOS, DRIVE_PATH_THUMBS } from "../photos/gallery.ts";
import { markHeld, unmarkFull } from "../photos/holders.ts";
import type { Drive, DriveEntry } from "../ports/drive-store.ts";
import type { Files } from "../ports/files.ts";
import { isSharedPhoto } from "../shared-in/inbox.ts";
import { eraseVideo } from "../video/video-paths.ts";
import { refuseThrown } from "../video/video-refusal.ts";
import type { ClearedList, ClearedRef } from "./cleared-list.ts";

export interface StagedOriginal {
  path: string;
  name: string;
  /** The grid picture; missing when the phone could not open the photo. */
  thumb?: string;
  takenAt?: string;
}

/** A photo the album lists already, whoever added it. */
export interface ListedOriginal extends ClearedRef {
  addedAt: number;
  isMine: boolean;
  /** All its bytes are on this phone for certain, and stay. */
  isHere: boolean;
}

export interface AddOriginalDeps {
  folderId: string;
  /** This phone's own drive in the album. */
  drive: Drive;
  fs: Files;
  /** Where originals are staged; a file from anywhere but here and `sharedInFolder` is refused. */
  stagingFolder: string;
  /** Where files that other apps shared to Justus wait, untouched, each share in a folder of its own. */
  sharedInFolder: string;
  cleared: ClearedList;
  inspect(path: string): Promise<InspectedPhoto>;
  /** sha256 of the whole file, 64 hex. */
  hashFile(path: string): Promise<string>;
  /** The same of a listed photo, read from its bytes on this phone. Rejects when they cannot be read. */
  hashListed(ref: ClearedRef): Promise<string>;
  freeBytes(): number;
  /** Every photo the album lists with this sha256. For somebody else's that is only what their phone wrote. */
  listedAs(sha256: string): Promise<ListedOriginal[]>;
  /** A phone connected now surely has this original. */
  isHeldByConnected(ref: ClearedRef): Promise<boolean>;
  /** Fetches an own original that is not on this phone again. Rejects when it stops arriving. */
  fetchAgain(ref: ClearedRef): Promise<void>;
  /** Deletes an own entry and everything stored for it. */
  deleteEntry(ref: ClearedRef): Promise<void>;
  newId(): string;
  now(): number;
  log: P2pLog;
}

export type AddOriginalResult =
  | { kind: "added"; id: string; path: string; addedAt: number; facts: OriginalFacts }
  /** Nothing was stored: this phone has the same bytes, now also of an own photo it had not. */
  | { kind: "alreadyHere"; ref: ClearedRef }
  | { kind: "refused"; why: "wrongFolder" | "notAPhoto" | "tooLarge" | "noSpace" | "writeFailed" };

type RefusedWhy = Extract<AddOriginalResult, { kind: "refused" }>["why"];

const PIECE_BYTES = 64 * 1024;
/** As far into a file as `readTakenAt` looks. */
const DATE_BYTES = 256 * 1024;

/** How the file of each format is named and served. */
export const FILE_KINDS = {
  jpeg: { ext: ".jpg", mime: "image/jpeg" },
  heic: { ext: ".heic", mime: "image/heic" },
  png: { ext: ".png", mime: "image/png" },
  webp: { ext: ".webp", mime: "image/webp" },
  other: { ext: ".bin", mime: "application/octet-stream" },
} as const;

interface StagingOptions {
  stagingFolder: string;
}

/**
 * Whether `path`, already resolved, is a file directly in the folder for originals. An add of smaller copies
 * refuses such a file: it still has the place it was taken in it.
 */
export function isStagedOriginal(path: string, options: StagingOptions): boolean {
  const folder = `${options.stagingFolder}/`;
  const name = path.slice(folder.length);
  return path.startsWith(folder) && !["", ".", ".."].includes(name) && !/[/\\]/.test(name);
}

type SharedInDeps = Pick<AddOriginalDeps, "sharedInFolder" | "fs">;

/**
 * Whether `path`, already resolved, is a photo that another app shared, and `thumb` its own grid picture: a share also
 * holds its list, the copy to show, and videos with the place they were taken. The folder of an unfinished share
 * starts with a dot.
 */
function isSharedIn({ path, thumb }: StagedOriginal, deps: SharedInDeps): boolean {
  const folder = `${deps.sharedInFolder}/`;
  if (!path.startsWith(folder)) return false;
  const [share] = path.slice(folder.length).split("/");
  const batchDir = `${folder}${share}`;
  if (share.startsWith(".")) return false;
  if (thumb !== undefined && !thumb.startsWith(`${batchDir}/`)) return false;
  const [file, small] = [path, thumb].map((each) => each?.slice(batchDir.length + 1));
  return file !== undefined && isSharedPhoto(batchDir, { file, thumb: small, files: deps.fs });
}

/**
 * Stores one picked photo byte for byte.
 * Inspect, hash, look for the same sha256 in the album, check free space (the file and 64 MB), write
 * `/photos/<id><ext>` with `writeStream`, then this phone's own `/held/<id>`, then delete the staged files.
 * `ext` follows the first bytes, `.bin` for format "other". A photo the album lists counts only when its bytes can
 * be had now. An own one that is not on this phone: fetched when a connected phone holds it, else stored under a
 * new id with the old date before the old entry goes. Somebody else's counts only when its bytes on this phone are
 * the same; else the photo is stored as this person's own, as the picked file may be deleted after this. A path that was written is never written again. On any failure nothing of the photo stays on the drive.
 * A refused file stays staged, so a retry can use it again.
 */
export async function addOriginal(
  file: StagedOriginal,
  deps: AddOriginalDeps,
): Promise<AddOriginalResult> {
  try {
    if (!areStaged(file, deps)) return { kind: "refused", why: "wrongFolder" };
    const result = await inspectAndAdd(file, deps);
    if (result.kind !== "refused") {
      deleteStaged(file, deps);
    }
    return result;
  } catch (thrown: unknown) {
    deps.log("error", { where: "original.add", err: errText(thrown) });
    const isFull = refuseThrown(thrown).code === "no-space";
    return { kind: "refused", why: isFull ? "noSpace" : "writeFailed" };
  }
}

/** A link in a folder could name any file on the phone, so only plain files count. */
function areStaged(file: StagedOriginal, deps: AddOriginalDeps): boolean {
  const paths = file.thumb === undefined ? [file.path] : [file.path, file.thumb];
  if (!paths.every((path) => isStagedOriginal(path, deps)) && !isSharedIn(file, deps)) return false;
  return paths.every((path) => deps.fs.lstatSync(path).isFile());
}

async function inspectAndAdd(
  file: StagedOriginal,
  deps: AddOriginalDeps,
): Promise<AddOriginalResult> {
  const inspected = await deps.inspect(file.path);
  if (!inspected.ok) return { kind: "refused", why: toRefusedWhy(inspected.why) };
  const { facts } = inspected;
  // One too large for a decoder opens on no phone, this one included. Of format "other" nobody expects it.
  if (facts.format !== "other" && !mayOpenFromOthers(inspected)) {
    return { kind: "refused", why: "tooLarge" };
  }
  const sha256 = await deps.hashFile(file.path);

  const listed = await deps.listedAs(sha256);
  const ref = await findAvailable(listed, { ...deps, sha256 });
  if (ref) return { kind: "alreadyHere", ref };

  if (deps.freeBytes() < facts.bytes + SPARE_BYTES) return { kind: "refused", why: "noSpace" };
  const old = listed.find(({ isMine }) => isMine);
  const addedAt = old?.addedAt ?? deps.now();
  const added = await store(file, { ...deps, facts, sha256, addedAt });
  if (old) {
    await deleteOldEntry(old, deps);
  }
  return { kind: "added", ...added, addedAt, facts };
}

interface PickedOptions extends AddOriginalDeps {
  /** Of the picked file. */
  sha256: string;
}

/** The listed photo that makes storing the picked file needless, if any. */
async function findAvailable(
  listed: readonly ListedOriginal[],
  options: PickedOptions,
): Promise<ClearedRef | undefined> {
  for (const photo of listed.filter(({ isHere }) => isHere)) {
    if (photo.isMine || (await isSameHere(photo, options))) return toRef(photo);
  }
  for (const photo of listed.filter(({ isMine }) => isMine)) {
    const ref = toRef(photo);
    const isHeld = await options.isHeldByConnected(ref);
    if (isHeld && (await isFetchedAgain(ref, options))) return ref;
  }
  return undefined;
}

async function isSameHere(photo: ListedOriginal, options: PickedOptions): Promise<boolean> {
  try {
    return (await options.hashListed(toRef(photo))) === options.sha256;
  } catch (thrown: unknown) {
    options.log("error", { where: "original.hashListed", err: errText(thrown) });
    return false;
  }
}

function toRef({ folderId, driveKey, id }: ClearedRef): ClearedRef {
  return { folderId, driveKey, id };
}

type InspectFailure = Extract<InspectedPhoto, { ok: false }>["why"];

function toRefusedWhy(why: InspectFailure): RefusedWhy {
  switch (why) {
    case "unreadable":
      // The read failed, which says nothing about the photo.
      return "writeFailed";
    case "file-too-large":
    case "too-many-pixels":
    case "side-too-long":
    case "progressive-too-large":
      return "tooLarge";
    default:
      return "notAPhoto";
  }
}

/** False when the phone that has it went away or stopped sending: then the picked file is stored. */
async function isFetchedAgain(ref: ClearedRef, deps: AddOriginalDeps): Promise<boolean> {
  deps.cleared.remove(ref);
  try {
    await deps.fetchAgain(ref);
    return true;
  } catch (thrown: unknown) {
    deps.log("error", { where: "original.fetchAgain", err: errText(thrown) });
    return false;
  }
}

/** The new entry stays when this fails: the old one may be gone in part, and has no bytes here. */
async function deleteOldEntry(old: ListedOriginal, deps: AddOriginalDeps): Promise<void> {
  const ref = toRef(old);
  try {
    await deps.deleteEntry(ref);
    deps.cleared.remove(ref);
  } catch (thrown: unknown) {
    deps.log("error", { where: "original.deleteOld", err: errText(thrown) });
  }
}

interface StoreOptions extends AddOriginalDeps {
  facts: OriginalFacts;
  sha256: string;
  addedAt: number;
}

interface StoredOriginal {
  id: string;
  path: string;
}

async function store(file: StagedOriginal, options: StoreOptions): Promise<StoredOriginal> {
  const { drive, fs, log, facts, sha256, addedAt } = options;
  const { ext, mime } = FILE_KINDS[facts.format];
  const takenAt = findTakenAt(file, options);
  const id = options.newId();
  const path = `${DRIVE_PATH_PHOTOS}/${id}${ext}`;
  const metadata: DriveEntry["metadata"] = {
    addedAt,
    name: file.name,
    mime,
    sha256,
    original: facts,
  };
  if (file.thumb !== undefined) {
    metadata.thumb = true;
  }
  if (takenAt !== undefined) {
    metadata.takenAt = takenAt;
  }
  try {
    if (file.thumb !== undefined) {
      await drive.put(
        `${DRIVE_PATH_THUMBS}/${id}${RENDITION_EXT}`,
        Buffer.from(fs.readFileSync(file.thumb)),
      );
    }
    await writeBytes(file.path, { drive, fs, path, metadata, bytes: facts.bytes });
    const [failed, isMarked] = await markHeld(drive, id);
    if (!isMarked) throw new Error(failed?.message ?? `no note can be written for ${id}`);
    return { id, path };
  } catch (thrown: unknown) {
    await unmarkFull(drive, id);
    await eraseVideo(drive, { id, ext, log });
    throw thrown;
  }
}

interface WriteOptions extends Pick<AddOriginalDeps, "drive" | "fs"> {
  path: string;
  metadata: Record<string, unknown>;
  /** The size that was inspected. */
  bytes: number;
}

async function writeBytes(file: string, options: WriteOptions): Promise<void> {
  const { drive, fs, path, metadata, bytes } = options;
  const handle = fs.openSync(file, "r");
  try {
    const writer = drive.writeStream(path, { metadata });
    try {
      const piece = Buffer.alloc(PIECE_BYTES);
      let written = 0;
      for (;;) {
        const length = fs.readSync(handle, piece, 0, PIECE_BYTES, written);
        if (length === 0) break;
        await writer.write(piece.subarray(0, length));
        written += length;
      }
      if (written !== bytes) throw new Error(`the photo has ${written} of ${bytes} bytes`);
      await writer.end();
    } catch (thrown: unknown) {
      await writer.abort();
      throw thrown;
    }
  } finally {
    fs.closeSync(handle);
  }
}

/** As the phone read it, else from the file itself. */
function findTakenAt(
  file: StagedOriginal,
  options: Pick<AddOriginalDeps, "fs">,
): string | undefined {
  const { fs } = options;
  if (file.takenAt !== undefined && TAKEN_AT_RE.test(file.takenAt)) return file.takenAt;
  const handle = fs.openSync(file.path, "r");
  try {
    const head = Buffer.alloc(DATE_BYTES);
    return readTakenAt(head.subarray(0, fs.readSync(handle, head, 0, DATE_BYTES, 0)));
  } finally {
    fs.closeSync(handle);
  }
}

function deleteStaged(file: StagedOriginal, deps: AddOriginalDeps): void {
  for (const path of [file.path, file.thumb]) {
    if (path === undefined) continue;
    try {
      deps.fs.rmSync(path, { force: true });
    } catch (thrown: unknown) {
      deps.log("error", { where: "original.deleteStaged", err: errText(thrown) });
    }
  }
}

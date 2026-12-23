/**
 * Copies one of this phone's own photos or videos from its drive in one album to its drive in
 * another. Only a photo with a small copy goes: one without could be an original, with the place
 * it was taken still in it.
 */
import { RENDITION_EXT } from "@justus/core";
import { copyFile } from "../drive-copy.ts";
import { errText } from "../p2p-log";
import type { CopyResult, Drive, DriveEntry } from "../ports/drive-store.ts";
import { DRIVE_PATH_PHOTOS, DRIVE_PATH_THUMBS } from "./gallery.ts";

/** The longest wait for a next part of a file. Both drives are on this phone. */
const COPY_WAIT_MS = 10_000;

export interface CopyOwnPhotoOptions {
  /** This phone's own drive in the album the photo is in, so another person's photo is never found. */
  from: Drive;
  /** This phone's own drive in the other album. */
  to: Drive;
  id: string;
  newId: () => string;
  nextAddedAt: () => number;
  /** Whether the disk has room for a file this big. */
  hasRoom: (bytes: number) => boolean;
}

export type OwnPhotoCopy =
  | { kind: "copied"; id: string; ext: string; size: number; metadata: DriveEntry["metadata"] }
  | { kind: "already-there" }
  | { kind: "not-found" }
  | { kind: "no-small-copy" }
  | { kind: "no-room" }
  | { kind: "failed"; reason: string };

/** Writes the small copy, then the photo, as a new photo on `to`. Anything but "copied" leaves nothing there. */
export async function copyOwnPhoto(options: CopyOwnPhotoOptions): Promise<OwnPhotoCopy> {
  const { from, to, id } = options;
  const source = await findPhoto(from, { matches: (entry) => idOf(entry) === id });
  if (!source) return { kind: "not-found" };
  const { sha256, thumb } = source.metadata;
  if (thumb !== true) return { kind: "no-small-copy" };
  const twin = sha256 && (await findPhoto(to, { matches: (e) => e.metadata.sha256 === sha256 }));
  if (twin) return { kind: "already-there" };
  if (!options.hasRoom(source.size)) return { kind: "no-room" };

  const copyId = options.newId();
  const ext = source.path.slice(`${DRIVE_PATH_PHOTOS}/${id}`.length);
  const metadata = { ...source.metadata, addedAt: options.nextAddedAt() };
  const smallCopy = smallCopyPath(copyId);
  const drives = { from, to, timeoutMs: COPY_WAIT_MS };
  const small = await tryCopy({ ...drives, path: smallCopyPath(id), as: { path: smallCopy } });
  if (small !== "copied") return { kind: "failed", reason: `small copy: ${small}` };
  const full = await tryCopy({
    ...drives,
    path: source.path,
    as: { path: `${DRIVE_PATH_PHOTOS}/${copyId}${ext}`, metadata },
  });
  if (full !== "copied") {
    await to.del(smallCopy);
    return { kind: "failed", reason: `photo: ${full}` };
  }
  return { kind: "copied", id: copyId, ext, size: source.size, metadata };
}

function smallCopyPath(id: string): string {
  return `${DRIVE_PATH_THUMBS}/${id}${RENDITION_EXT}`;
}

/** The id in a photo's path: the file name without its extension. */
function idOf(entry: DriveEntry): string {
  const name = entry.path.slice(DRIVE_PATH_PHOTOS.length + 1);
  return name.split(".", 1)[0] ?? name;
}

interface FindPhotoOptions {
  matches: (entry: DriveEntry) => boolean;
}

async function findPhoto(drive: Drive, options: FindPhotoOptions): Promise<DriveEntry | undefined> {
  for await (const entry of drive.list(DRIVE_PATH_PHOTOS)) {
    if (options.matches(entry)) return entry;
  }
  return undefined;
}

/** `copyFile`, with what it throws as text. */
function tryCopy(options: Parameters<typeof copyFile>[0]): Promise<CopyResult | string> {
  return copyFile(options).catch(errText);
}

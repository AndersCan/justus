/**
 * Copies one of this phone's own photos or videos from its drive in one album to its drive in
 * another. Only a photo with a small copy goes: one without could be an original, with the place
 * it was taken still in it. Nothing goes into or out of an album of originals.
 */
import { type AlbumKind, RENDITION_EXT } from "@justus/core";
import { copyFile } from "../drive-copy.ts";
import { errText, type P2pLog } from "../p2p-log";
import type { Drive, DriveEntry } from "../ports/drive-store.ts";
import type { CancelSwitch } from "../video/cancel-switch.ts";
import type { UnfinishedAdds } from "../video/unfinished-adds.ts";
import { eraseVideo, VIDEO_EXT, videoPathsOf } from "../video/video-paths.ts";
import { refuse, refuseThrown, type VideoRefusal } from "../video/video-refusal.ts";
import { DRIVE_PATH_PHOTOS, DRIVE_PATH_THUMBS } from "./gallery.ts";

/** The longest wait for a next part of a file. Both drives are on this phone. */
const COPY_WAIT_MS = 10_000;

export interface CopyOwnPhotoOptions {
  /** This phone's own drive in the album the photo is in, so another person's photo is never found. */
  from: Drive;
  /** This phone's own drive in the other album. */
  to: Drive;
  id: string;
  /** What the two albums hold. A copy goes only between two albums known to hold smaller copies. */
  kinds?: { from: AlbumKind; to: AlbumKind };
  newId: () => string;
  nextAddedAt: () => number;
  /** Whether the disk has room for a file this big. */
  hasRoom: (bytes: number) => boolean;
  /** Videos being written. One the app is killed in is erased at the next start. */
  unfinished: Pick<UnfinishedAdds, "begin" | "end">;
  /** Settled when the copy counts as done. */
  cancelSwitch: Pick<CancelSwitch, "settle">;
  /** Why the copy must stop now, asked between the pieces of a file. */
  findStop: () => CopyStop | undefined;
  log: P2pLog;
}

/** "give-way": other work waits for the album, so this copy starts again after it. "not-found": the photo's album is going. */
export type CopyStop = VideoRefusal | { kind: "give-way" } | { kind: "not-found" };

export type OwnPhotoCopy =
  | CopyStop
  | { kind: "copied"; id: string; ext: string; size: number; metadata: DriveEntry["metadata"] }
  | { kind: "already-there" }
  | { kind: "no-small-copy" }
  | { kind: "no-room" }
  | { kind: "failed"; reason: string };

/** Writes the small copy, then the photo, as a new photo on `to`. Anything but "copied" leaves nothing there. */
export async function copyOwnPhoto(options: CopyOwnPhotoOptions): Promise<OwnPhotoCopy> {
  const { from, to, id, kinds } = options;
  const isRefused = kinds !== undefined && (kinds.from !== "copies" || kinds.to !== "copies");
  if (isRefused) return refuseOriginals();
  const source = await findPhoto(from, { matches: (entry) => idOf(entry) === id });
  if (!source) return { kind: "not-found" };
  const { sha256, thumb, original } = source.metadata;
  if (original !== undefined) return refuseOriginals();
  if (thumb !== true) return { kind: "no-small-copy" };
  const twin = sha256 && (await findPhoto(to, { matches: (e) => e.metadata.sha256 === sha256 }));
  if (twin) return { kind: "already-there" };
  if (!options.hasRoom(source.size)) return { kind: "no-room" };

  const copyId = options.newId();
  const ext = source.path.slice(`${DRIVE_PATH_PHOTOS}/${id}`.length);
  const files: PhotoFiles = { source, copyId, ext };
  return writeAll(files, options);
}

function refuseOriginals(): OwnPhotoCopy {
  return { kind: "failed", reason: "only photos of albums with smaller copies can be copied" };
}

interface PhotoFiles {
  source: DriveEntry;
  copyId: string;
  ext: string;
}

/** Erases what it wrote when the copy fails or stops. A video takes long to write, so the app can be killed in it: what is there then is erased at the next start. */
async function writeAll(files: PhotoFiles, options: CopyOwnPhotoOptions): Promise<OwnPhotoCopy> {
  const { to, unfinished, log } = options;
  const { copyId, ext } = files;
  const isVideo = ext === VIDEO_EXT;
  const add = { driveKey: to.key, id: copyId };
  let copy: OwnPhotoCopy;
  try {
    if (isVideo) {
      unfinished.begin(add);
    }
    copy = await writeCopy(files, options);
  } catch (thrown: unknown) {
    copy = toFailure(thrown, { file: "photo" });
  }
  const isClean = copy.kind === "copied" || (await eraseVideo(to, { id: copyId, ext, log }));
  if (isVideo && isClean) {
    unfinished.end(add);
  }
  return copy;
}

/** What a failed or stopped copy wrote is left for `writeAll` to erase. */
async function writeCopy(files: PhotoFiles, options: CopyOwnPhotoOptions): Promise<OwnPhotoCopy> {
  const { from, to, id, cancelSwitch } = options;
  const { source, copyId, ext } = files;
  const metadata = { ...source.metadata, addedAt: options.nextAddedAt() };
  let stop: CopyStop | undefined;
  const drives = {
    from,
    to,
    timeoutMs: COPY_WAIT_MS,
    shouldStop() {
      stop = options.findStop();
      return stop !== undefined;
    },
  };
  const paths = videoPathsOf(copyId, { ext });
  const steps = [
    { file: "small copy", path: smallCopyPath(id), as: { path: paths.poster } },
    { file: "photo", path: source.path, as: { path: paths.video, metadata } },
  ];
  for (const { file, path, as } of steps) {
    try {
      const outcome = await copyFile({ ...drives, path, as });
      if (outcome !== "copied") return { kind: "failed", reason: `${file}: ${outcome}` };
    } catch (thrown: unknown) {
      return stop ?? toFailure(thrown, { file });
    }
  }
  if (!cancelSwitch.settle()) return refuse("cancelled");
  return { kind: "copied", id: copyId, ext, size: source.size, metadata };
}

interface FailedFile {
  file: string;
}

function toFailure(thrown: unknown, options: FailedFile): OwnPhotoCopy {
  return refuseThrown(thrown).code === "no-space"
    ? { kind: "no-room" }
    : { kind: "failed", reason: `${options.file}: ${errText(thrown)}` };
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

/**
 * Fetches every photo and video of an album this phone keeps in full, one file at a time. Ports only: no photo-store.
 */
import { BIG_VIDEO_BYTES, type KeepAllPause, type PhotoHolders } from "@justus/core";
import type { Drive, RangeStream } from "../ports/drive-store";
import type { NotSent } from "../video/fetch-room";
import type { ReadTo } from "../membership/records";
import type { GalleryLog } from "../photos/gallery";
import { errText } from "../p2p-log";

/** The longest wait for the next part of a file. */
export const PIECE_TIMEOUT_MS = 20_000;
/** Fetched between two looks at `whyStop`, so leaving WiFi ends a long video soon. */
export const PIECE_BYTES = 4 * 1024 * 1024;

export interface KeepablePhoto {
  id: string;
  /** Path of the shared copy in the adder's drive. */
  path: string;
  driveKey: string;
  size: number;
  addedAt: number;
  /** The version of the adder's drive that the file came with. */
  driveVersion?: number | undefined;
  isVideo: boolean;
  /** A photo of an Originals album: whoever added it may have cleared it, so only `holders` says who has it. */
  isOriginal?: true;
  holders: PhotoHolders | undefined;
}

/** How many of the files after the one that comes `KeepFilesOptions.onRead` gets. */
const NEXT_FILES = 3;

export interface FileToKeep {
  id: string;
  path: string;
  driveKey: string;
  /** As the album's list gives it; the drive's own answer counts once a piece was read. */
  size: number;
  isVideo: boolean;
}

export interface FilesToKeepOptions {
  /** Whether a phone, by its drive key in the album, is connected now. */
  connected: (driveKey: string) => boolean;
  /** Whether it is the drive of a lost phone, and a computer of its person is connected: nobody says what that has. */
  isWithComputer?: (driveKey: string) => boolean;
  /** Leaves out videos over `BIG_VIDEO_BYTES`. */
  skipsBigVideos?: boolean;
  /** Videos before photos. */
  videosFirst?: boolean;
  /** Ids the person put first, in this order. One of them comes also when `skipsBigVideos` leaves it out. */
  first?: readonly string[];
  isUnwanted?: IsUnwanted;
}

/** True for an original this phone cleared, or refused to open: fetching it again would only take space. */
export type IsUnwanted = (file: Pick<FileToKeep, "id" | "driveKey">) => boolean;

/**
 * The files this phone still has to fetch and can fetch now.
 * - `holders` undefined, or its kind not "inAlbum" -> left out.
 * - `holders.here` -> left out.
 * - `skipsBigVideos` and a video over `BIG_VIDEO_BYTES` -> left out, unless its id is in `first`.
 * - `isUnwanted` -> left out.
 * - neither the adder (`driveKey`) nor anyone in `holders.others` is connected, and not `isWithComputer` -> left
 *   out. The adder of an original counts only when in `holders.others`.
 * - order: those in `first`, in its order; then the rest, of these those of `isWithComputer` last, as nobody may
 *   have them; photos before videos, or videos before photos with `videosFirst`; within each, newest `addedAt`
 *   first, then `id` ascending.
 */
export function filesToKeep(
  photos: readonly KeepablePhoto[],
  options: FilesToKeepOptions,
): FileToKeep[] {
  const wantedPhotos = photos.filter((photo) => isWanted(photo, options));
  const sorted = wantedPhotos.sort(comparePhotos);
  const videos = sorted.filter((photo) => photo.isVideo);
  const stills = sorted.filter((photo) => !photo.isVideo);
  const wanted = options.videosFirst === true ? [...videos, ...stills] : [...stills, ...videos];
  const known: KeepablePhoto[] = [];
  const others: KeepablePhoto[] = [];
  for (const photo of wanted) {
    if (isWithSomebody(photo, options)) {
      known.push(photo);
    } else if (options.isWithComputer?.(photo.driveKey) === true) {
      others.push(photo);
    }
  }
  const ordered = [...known, ...others];
  const firstIds = [...new Set(options.first ?? [])];
  const firsts = firstIds.flatMap((id) => ordered.filter((photo) => photo.id === id));
  const rest = ordered.filter((photo) => !firstIds.includes(photo.id));
  return [...firsts, ...rest].map(({ id, path, driveKey, size, isVideo }) => ({
    id,
    path,
    driveKey,
    size,
    isVideo,
  }));
}

interface CountToKeepOptions {
  isUnwanted: IsUnwanted;
}

/** What a computer lacks of an album: also of one that its person was taken out of, which gets nothing more. */
export function countToKeep<File extends Pick<KeepablePhoto, "id" | "driveKey" | "holders">>(
  files: readonly File[],
  options: CountToKeepOptions,
): { toKeep: number; notKept: number; lacking: File[] } {
  const toKeep = files.filter((file) => !options.isUnwanted(file));
  const lacking = toKeep.filter(({ holders }) => !holders?.here);
  return { toKeep: toKeep.length, notKept: files.length - toKeep.length, lacking };
}

interface ReadToOptions {
  /** The person's phone's own drive in the album. */
  drive: string;
}

/**
 * How much of the phone's own drive the listed files show was read: up to the newest of them, as whatever was written
 * before that one was listed with it. The drive's own version could be higher than what was listed.
 */
export function readToOf(
  files: readonly Pick<KeepablePhoto, "driveKey" | "driveVersion">[],
  options: ReadToOptions,
): ReadTo {
  let length = 0;
  for (const { driveKey, driveVersion } of files) {
    if (driveKey !== options.drive || driveVersion === undefined) continue;
    length = Math.max(length, driveVersion);
  }
  return { drive: options.drive, length };
}

function isWanted(photo: KeepablePhoto, options: FilesToKeepOptions): boolean {
  const { holders } = photo;
  const isBigVideo = photo.isVideo && photo.size > BIG_VIDEO_BYTES;
  const isFirst = options.first?.includes(photo.id) === true;
  const isBigVideoLeftOut = isBigVideo && options.skipsBigVideos === true;
  if (isBigVideoLeftOut && !isFirst) {
    return false;
  }
  if (holders === undefined || holders.kind !== "inAlbum" || holders.here) {
    return false;
  }
  return options.isUnwanted?.(photo) !== true;
}

function isWithSomebody(photo: KeepablePhoto, options: FilesToKeepOptions): boolean {
  const { holders } = photo;
  const others = holders?.kind === "inAlbum" ? holders.others : [];
  const sources = others.map((member) => member.key);
  if (photo.isOriginal !== true) {
    sources.push(photo.driveKey);
  }
  return sources.some((key) => options.connected(key));
}

/** Newest first, then by id; photos and videos are split apart before this. */
function comparePhotos(left: KeepablePhoto, right: KeepablePhoto): number {
  if (left.addedAt !== right.addedAt) {
    return right.addedAt - left.addedAt;
  }
  return left.id < right.id ? -1 : 1;
}

/**
 * Why a run ends before its last file. "ended": switched off, or the album is no longer open here. "overtaken":
 * another file has to come before the one under way.
 */
export type KeepStop = "ended" | "overtaken" | KeepAllPause;

export interface KeepFilesOptions {
  driveOf: (driveKey: string) => Pick<Drive, "readRange" | "has"> | undefined;
  /** Asked before every file and before every piece of `PIECE_BYTES`; undefined: go on. */
  whyStop: () => KeepStop | undefined;
  /** Whether a file of `size` bytes may be fetched, asked before its first piece and again before each further one (`isRunning`). */
  whyNotFetch: (
    file: FileToKeep,
    options: { size: number; isRunning: boolean },
  ) => Promise<NotSent | undefined>;
  /** Asked before every piece, and again before `landed`: a photo can be cleared or refused while a run goes on. */
  isUnwanted?: IsUnwanted;
  /** Called before the first piece of every file whose drive is known. */
  fileStarts?: (file: FileToKeep) => void;
  /**
   * Called for every part that is read, so often: `file` with its size as the drive gives it, and the ids of the
   * first few files after it.
   */
  onRead?: (file: FileToKeep, next: readonly string[]) => void;
  /** Called once per file that is now whole on this phone. */
  landed: (id: string) => Promise<void>;
  log: GalleryLog;
}

export interface KeepRun {
  /** Files that became whole on this phone. */
  kept: number;
  /** Files whose bytes stopped coming although a phone that has them is connected. */
  gaveUp: number;
  /** Unset when every file was tried. */
  stopped?: KeepStop;
}

/**
 * Fetches `files` in order, one at a time, each in ranges of `PIECE_BYTES` whose bytes are read and thrown away
 * (reading keeps them in the drive). Never rejects.
 * - `whyStop` gives a reason -> no further read; the open stream is destroyed; `stopped` is that reason.
 * - `driveOf` gives undefined -> next file.
 * - the first `readRange` says "missing" or "outside" -> next file.
 * - `isUnwanted` says true -> next file.
 * - `whyNotFetch` says "tooLarge" -> next file.
 * - it says "noSpace" -> next file, and `stopped` is "noSpace" at the end unless `whyStop` ended the run: a long
 *   video that does not fit must not hold up what comes after it. From then on photos are tried only when smaller
 *   than the smallest file that did not fit, as there can be thousands; every video is, as most of it can be here.
 * - "timedOut", or an error from a read or its stream -> logged as `keepAll.gaveUp` with the file's id cut to 8
 *   characters and counted in `gaveUp`, then next file: one phone out of reach must not hold up files another phone has.
 * - after the last piece `has(path)` is true -> `landed(id)`, counted in `kept`; false -> next file, not counted.
 * - `landed` rejects -> logged as an error, the file still counts.
 */
export async function keepFiles(
  files: readonly FileToKeep[],
  options: KeepFilesOptions,
): Promise<KeepRun> {
  const run: KeepRun = { kept: 0, gaveUp: 0 };
  let smallestRefused: number | undefined;
  for (const [at, file] of files.entries()) {
    const isTooLarge = smallestRefused !== undefined && file.size >= smallestRefused;
    if (isTooLarge && !file.isVideo) {
      continue;
    }
    const next = files.slice(at + 1, at + 1 + NEXT_FILES).map(({ id }) => id);
    const end = await fetchFile(file, { ...options, next }).catch((thrown: unknown): FileEnd => {
      options.log("keepAll.gaveUp", { file: file.id.slice(0, 8), err: errText(thrown) });
      return "gaveUp";
    });
    if (end === "kept") {
      run.kept++;
      await tellLanded(file, options);
    } else if (end === "gaveUp") {
      run.gaveUp++;
    } else if (typeof end === "object") {
      smallestRefused =
        smallestRefused === undefined
          ? end.refusedSize
          : Math.min(smallestRefused, end.refusedSize);
    } else if (end !== "skipped") {
      return { ...run, stopped: end };
    }
  }
  return smallestRefused === undefined ? run : { ...run, stopped: "noSpace" };
}

/** A file that did not fit, with the size that was refused. */
interface NoSpaceRefusal {
  refusedSize: number;
}

type FileEnd = "kept" | "gaveUp" | "skipped" | KeepStop | NoSpaceRefusal;

async function tellLanded(file: FileToKeep, options: KeepFilesOptions): Promise<void> {
  try {
    await options.landed(file.id);
  } catch (thrown: unknown) {
    options.log("error", { where: "keepAll.landed", err: errText(thrown) });
  }
}

interface FetchFileOptions extends KeepFilesOptions {
  next: readonly string[];
}

async function fetchFile(file: FileToKeep, options: FetchFileOptions): Promise<FileEnd> {
  const drive = options.driveOf(file.driveKey);
  if (drive === undefined) {
    return "skipped";
  }
  options.fileStarts?.(file);
  let size = file.size;
  let start = 0;
  do {
    const stop = options.whyStop();
    if (stop !== undefined) {
      return stop;
    }
    if (options.isUnwanted?.(file) === true) {
      return "skipped";
    }
    const refusal = await options.whyNotFetch(file, { size, isRunning: start > 0 });
    if (refusal !== undefined) {
      return refusal === "noSpace" ? { refusedSize: size } : "skipped";
    }
    const end = start + PIECE_BYTES - 1;
    const piece = await drive.readRange(file.path, { start, end, timeoutMs: PIECE_TIMEOUT_MS });
    if (piece.kind === "timedOut") {
      options.log("keepAll.gaveUp", { file: file.id.slice(0, 8), err: "timed out" });
      return "gaveUp";
    }
    if (piece.kind !== "open") {
      return "skipped";
    }
    size = piece.size;
    const onRead = () => options.onRead?.({ ...file, size }, options.next);
    const cut = await readAway(piece.stream, { whyStop: options.whyStop, onRead });
    if (cut !== undefined) {
      return cut;
    }
    start += PIECE_BYTES;
  } while (start < size);
  const isWhole = await drive.has(file.path);
  return isWhole && options.isUnwanted?.(file) !== true ? "kept" : "skipped";
}

/**
 * Reads to the end without keeping the bytes: the drive has stored them by then. A reason to stop
 * that comes up on the way ends the read there, so that a phone that leaves WiFi spends no mobile data.
 */
async function readAway(
  stream: RangeStream,
  options: Pick<KeepFilesOptions, "whyStop"> & { onRead: () => void },
): Promise<KeepStop | undefined> {
  const chunks = stream[Symbol.asyncIterator]();
  let next = await chunks.next();
  while (next.done !== true) {
    const stop = options.whyStop();
    if (stop !== undefined) {
      stream.destroy();
      return stop;
    }
    options.onRead();
    next = await chunks.next();
  }
  return undefined;
}

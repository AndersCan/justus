/**
 * Fetches every photo and video of an album this phone keeps in full, one file at a time. Ports only: no photo-store.
 */
import type { KeepAllPause, PhotoHolders } from "@justus/core";
import type { Drive } from "../ports/drive-store";
import type { NotSent } from "../video/fetch-room";
import type { GalleryLog } from "../photos/gallery";

/** The longest wait for the next part of a file. */
export const PIECE_TIMEOUT_MS = 20_000;
/** Fetched between two looks at `whyStop`, so leaving WiFi ends a long video soon. */
export const PIECE_BYTES = 4 * 1024 * 1024;

export interface KeepablePhoto {
  id: string;
  /** Path of the shared copy in the adder's drive. */
  path: string;
  driveKey: string;
  addedAt: number;
  isVideo: boolean;
  holders: PhotoHolders | undefined;
}

export interface FileToKeep {
  id: string;
  path: string;
  driveKey: string;
}

export interface FilesToKeepOptions {
  /** Whether a phone, by its drive key in the album, is connected now. */
  connected: (driveKey: string) => boolean;
}

/**
 * The files this phone still has to fetch and can fetch now.
 * - `holders` undefined, or its kind not "inAlbum" -> left out.
 * - `holders.here` -> left out.
 * - neither the adder (`driveKey`) nor anyone in `holders.others` is connected -> left out.
 * - order: photos before videos; within each, newest `addedAt` first, then `id` ascending.
 */
export function filesToKeep(
  photos: readonly KeepablePhoto[],
  options: FilesToKeepOptions,
): FileToKeep[] {
  throw new Error("skeleton-notimplemented");
}

/** Why a run ends before its last file. "ended": switched off, or the album is no longer open here. */
export type KeepStop = "ended" | KeepAllPause;

export interface KeepFilesOptions {
  driveOf: (driveKey: string) => Pick<Drive, "readRange" | "has"> | undefined;
  /** Asked before every file and before every piece of `PIECE_BYTES`; undefined: go on. */
  whyStop: () => KeepStop | undefined;
  /** Whether a file of `size` bytes may be fetched, asked once its size is known and again before each further piece (`isRunning`). */
  whyNotFetch: (
    file: FileToKeep,
    options: { size: number; isRunning: boolean },
  ) => Promise<NotSent | undefined>;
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
 * - `whyNotFetch` says "tooLarge" -> next file; "noSpace" -> `stopped: "noSpace"`.
 * - "timedOut", or an error from a read or its stream -> logged as `keepAll.gaveUp` with the file's id cut to 8
 *   characters and counted in `gaveUp`, then next file: one phone out of reach must not hold up files another phone has.
 * - after the last piece `has(path)` is true -> `landed(id)`, counted in `kept`; false -> next file, not counted.
 * - `landed` rejects -> logged as an error, the file still counts.
 */
export async function keepFiles(
  files: readonly FileToKeep[],
  options: KeepFilesOptions,
): Promise<KeepRun> {
  throw new Error("skeleton-notimplemented");
}

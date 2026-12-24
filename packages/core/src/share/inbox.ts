import type { PickedMedia } from "../media/events";
import type { VideoEncoderErrorCode } from "../media/video-encoder";

/** Folder under the worklet cacheDir where a host puts photos shared to Justus from another app. */
export const SHARED_IN_DIR = "shared-in";
export const SHARED_IN_MANIFEST = "batch.json";
export const SHARED_IN_VERSION = 1;
/** Extensions a shared original may have (lowercase, no dot). */
export const SHARED_IN_EXTS = ["jpg", "jpeg", "png", "gif", "webp", "heic"] as const;
/** Extension of every shared video, whatever its format: the phone reads the format from the file. */
export const SHARED_IN_VIDEO_EXT = "video";

/** One file entry as a host writes it. Paths are bare file names inside the batch dir. */
export type SharedInFile = {
  file: string;
  name?: string;
  display?: string;
  thumb?: string;
  takenAt?: string;
  /** Why the phone did not copy this video. Its file is then empty. */
  error?: VideoEncoderErrorCode;
};

export type SharedInManifest = {
  version: 1;
  id: string;
  receivedAt: string;
  items: SharedInFile[];
  /** Photos the host left out of the batch because it could not prepare them. */
  skipped?: number;
  /** How many files the share had past `MAX_PICK`. Absent when all fitted. */
  leftOut?: number;
};

/** What the web gets: the same shape `media.pickMedia` returns for a photo, plus the original's type and a URL serving its bytes. */
export type SharedPhoto = PickedMedia & { type: string; url: string };

/**
 * `videos` counts the videos the phone has not taken yet with `media.takeSharedVideos`; absent when there are none.
 * `leftOut` counts the files past the `MAX_PICK` a share may have; absent when all fitted.
 */
export type SharedBatch = {
  id: string;
  receivedAt: string;
  photos: SharedPhoto[];
  videos?: number;
  /** Photos the host left out of the batch because it could not prepare them. */
  skipped?: number;
  leftOut?: number;
};

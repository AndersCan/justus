/**
 * The video encoder port. Three hosts implement it: the browser (also the desktop app), Android
 * and iOS. A host only probes and obeys: sizes, rates and limits come from this package.
 */

/** Why a pick or a job failed. The person sees a sentence chosen from this, never `detail`. */
export const VIDEO_ENCODER_ERRORS = [
  "unreadable",
  // The file is stored online, and the device could not fetch it.
  "not-downloaded",
  // The device refused to hand over the file.
  "no-access",
  // Longer than the pick allowed, found before the file was copied.
  "too-long",
  "copy-protected",
  "unsupported-source",
  "cannot-encode",
  "cannot-convert-hdr",
  "sound-would-be-lost",
  "no-space",
  "interrupted",
  "cancelled",
  "busy",
  "failed",
] as const;

export type VideoEncoderErrorCode = (typeof VIDEO_ENCODER_ERRORS)[number];

export interface VideoEncoderFailure {
  error: VideoEncoderErrorCode;
  /** For the log only: no file names, no location. */
  detail?: string;
}

/** Which outputs this device can encode from this source. */
export interface VideoEncodeAbility {
  short720: boolean;
  short1080: boolean;
}

/** A picked video the host can read. A value the host cannot know is absent, never guessed. */
export interface PickedVideo {
  id: string;
  name: string;
  /** When it was filmed, in the format photos use. */
  takenAt?: string;
  bytes: number;
  /** Of the picked file, so adding the same video twice is caught. */
  sha256: string;
  durationMs: number;
  /** As displayed, after rotation. */
  width: number;
  /** As displayed, after rotation. */
  height: number;
  rotation: 0 | 90 | 180 | 270;
  codec: string;
  fps: number;
  bitrate: number;
  hdr: boolean;
  /** Absent when the video has no sound. */
  audioCodec?: string;
  audioChannels?: number;
  /** Longest time between two keyframes. */
  keyframeGapMs?: number;
  /** The file hides footage that a player skips, so it may not be copied as it is. */
  hasTrimEdit: boolean;
  canEncode: VideoEncodeAbility;
}

/** A picked file the host could not read. */
export interface UnreadableVideo extends VideoEncoderFailure {
  id: string;
  name: string;
}

export type PickedVideoItem = PickedVideo | UnreadableVideo;

export type PickVideosArgs = {
  limit: number;
  /** A host that must copy a picked file answers `too-long` for a longer one before it copies. */
  maxDurationMs?: number;
  /** Take the videos of these shared batches out of the inbox instead of opening the picker. */
  shared?: string[];
};

export interface PickVideosResult {
  /** Empty when the person closed the picker. */
  items: PickedVideoItem[];
}

export type ShrinkVideoArgs = {
  id: string;
  /** `remux` copies the picture and sound into a clean file without encoding them again. */
  mode: "encode" | "remux";
  /** As displayed. */
  width: number;
  /** As displayed. */
  height: number;
  /** Bits a second. */
  videoBitrate: number;
  /** Bits a second. */
  audioBitrate: number;
  maxFps: number;
  keyframeSeconds: number;
};

export interface ShrunkVideo {
  path: string;
  /** A JPEG the size of a photo thumbnail. */
  posterPath: string;
  bytes: number;
  /** Which encoder made it, for the log. */
  encoder: string;
  elapsedMs: number;
}

export type ShrinkVideoResult = ShrunkVideo | VideoEncoderFailure;

export type VideoIdArgs = {
  id: string;
};

export interface VideoProgress {
  id: string;
  /** Whole numbers that only rise, at most four a second. */
  percent: number;
  /** Picture and sound made so far, without the file's index. Absent where the host does not know. */
  bytes?: number;
}

export interface VideoEncoder {
  pickVideos(args: PickVideosArgs): Promise<PickVideosResult>;
  /**
   * One job at a time: a second call queues nothing and answers `busy`. On a phone, a call for the
   * video that is being shrunk takes up that job, and the earlier call ends as `interrupted`.
   */
  shrinkVideo(args: ShrinkVideoArgs): Promise<ShrinkVideoResult>;
  /** Stops the job and removes its output. The source stays, so it can be shrunk again. */
  cancelVideo(args: VideoIdArgs): Promise<void>;
  /** Removes every file of that id. Safe to call twice. */
  releaseVideo(args: VideoIdArgs): Promise<void>;
  /** Answers a function that stops listening. */
  onVideoProgress(listener: (progress: VideoProgress) => void): () => void;
}

export function isVideoEncoderFailure(value: object): value is VideoEncoderFailure {
  return "error" in value;
}

import type { PickedVideo, PickVideosResult, VideoEncoder, VideoFile } from "@justus/core";
import type {
  ShrunkVideo,
  VideoQuality,
  VideoReason,
  VideoRef,
} from "../machines/video/add-video-machine";

export interface PickRequest {
  limit: number;
  /** Files the page already has. Browsers need them; a phone opens its own picker. */
  files?: File[];
  /** Batches another app shared: a phone takes their videos and opens no picker. */
  shared?: string[];
}

/** The picker or the reading failed as a whole. A single file that cannot be read is an item of the result. */
export interface PickFailure {
  failure: string;
}

export interface SaveRequest {
  video: VideoRef;
  picked: PickedVideo;
  file: ShrunkVideo;
  quality: VideoQuality;
  /** Names this save for the backend. */
  jobId: string;
  /** Aborts when the video is no longer wanted. The save then stops if it still can. */
  signal: AbortSignal;
}

/** The new entry's id in the album, or why there is none. */
export type LandedSave = { id: string } | { reason: VideoReason };

/** Where videos are picked, shrunk and saved: this browser, or the phone app around the page. */
export interface VideoHost {
  pick(request: PickRequest): Promise<PickVideosResult | PickFailure>;
  encoder: Omit<VideoEncoder, "pickVideos">;
  /** "strict" when a file over its rate means pictures at their coarsest. Measured for a browser; not for phones. */
  rateControl: "strict" | "loose";
  /** The picked file, on a host that lets the page read it. */
  openSource(id: string): VideoFile | undefined;
  /** The poster as an image address the page can draw, on a host that lets the page read its files. Never rejects. */
  readPoster(path: string): Promise<string | undefined>;
  /** Answers the id even when the entry landed after the signal aborted. Never rejects. */
  save(request: SaveRequest): Promise<LandedSave>;
}

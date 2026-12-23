import { VIDEO_LIMITS } from "@justus/core";
import type { VideoRow, VideoRowState } from "../add-video/video-rows";
import { copy } from "../copy/copy";
import { videoSize } from "../utils/video-words";
import type { VideoQuality, VideoReason } from "../machines/video/add-video-machine";

const MS_PER_MINUTE = 60_000;

/** The longest video an album takes. */
export const MAX_VIDEO_MINUTES = VIDEO_LIMITS.durationMs / MS_PER_MINUTE;

const STATES: Readonly<
  Record<Exclude<VideoRowState, "notAdded">, (quality: VideoQuality) => string>
> = {
  waitingForPhotos: () => copy("video_add.waiting_for_photos"),
  waiting: () => copy("video_add.waiting"),
  checking: () => copy("video_add.checking"),
  shrinking: () => copy("video_add.shrinking"),
  saving: () => copy("video_add.saving"),
  restarting: (quality) =>
    quality === "high" ? copy("video_add.restarting_high") : copy("video_add.restarting_default"),
  added: () => copy("video_add.added"),
};

const REASONS: Readonly<Record<VideoReason, () => string>> = {
  cannotRead: () => copy("video_add.cannot_read"),
  notDownloaded: () => copy("video_add.not_downloaded"),
  noAccess: () => copy("video_add.no_access"),
  copyProtected: () => copy("video_add.copy_protected"),
  cannotDecode: () => copy("video_add.cannot_decode"),
  cannotEncode: () => copy("video_add.cannot_encode"),
  cannotConvertHdr: () => copy("video_add.cannot_convert_hdr"),
  cannotShrink: () => copy("video_add.cannot_shrink"),
  soundLost: () => copy("video_add.sound_lost"),
  tooLong: () => copy("video_add.too_long", { minutes: MAX_VIDEO_MINUTES }),
  tooBig: () => copy("video_add.too_big", { size: videoSize(VIDEO_LIMITS.bytes) }),
  noSpace: () => copy("video_add.no_space"),
  alreadyThere: () => copy("video_add.already_there"),
  writeFailed: () => copy("video_add.write_failed"),
  interrupted: () => copy("video_add.interrupted"),
  cancelled: () => copy("video_add.cancelled"),
  closedWhileAdding: () => copy("video_add.closed_while_adding"),
  addRightLost: () => copy("video_add.add_right_lost"),
};

/** What the video is doing, or why it was not added and what to do next. */
export function videoStateText(row: Pick<VideoRow, "state" | "reason" | "quality">): string {
  if (row.state !== "notAdded") {
    return STATES[row.state](row.quality);
  }
  return REASONS[row.reason ?? "writeFailed"]();
}

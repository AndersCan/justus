import { VIDEO_LIMITS } from "@justus/core";
import type { VideoRow, VideoRowState } from "../add-video/video-rows";
import { copy } from "../copy/copy";
import { videoSize } from "../utils/video-words";
import type { VideoQuality, VideoReason, VideoSizes } from "../machines/video/add-video-machine";

const MS_PER_MINUTE = 60_000;

/** The longest video an album takes. */
export const MAX_VIDEO_MINUTES = VIDEO_LIMITS.durationMs / MS_PER_MINUTE;

type RowFacts = Pick<VideoRow, "state" | "reason" | "quality" | "sizes">;

const STATES: Readonly<
  Record<Exclude<VideoRowState, "notAdded">, (row: Pick<RowFacts, "quality" | "sizes">) => string>
> = {
  waitingForPhotos: () => copy("video_add.waiting_for_photos"),
  waiting: () => copy("video_add.waiting"),
  checking: () => copy("video_add.checking"),
  shrinking: (row) =>
    row.sizes === undefined ? copy("video_add.checking") : shrinkingText(row.sizes, row),
  saving: () => copy("video_add.saving"),
  restarting: (row) =>
    row.quality === "high"
      ? copy("video_add.restarting_high")
      : copy("video_add.restarting_default"),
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
export function videoStateText(row: RowFacts): string {
  if (row.state !== "notAdded") {
    return STATES[row.state](row);
  }
  return REASONS[row.reason ?? "writeFailed"]();
}

interface QualityOptions {
  quality: VideoQuality;
}

/** From the picked file's size to the copy's, so that nobody takes the copy for a larger file. */
function shrinkingText(sizes: VideoSizes, options: QualityOptions): string {
  const original = videoSize(sizes.original);
  const size = videoSize(
    options.quality === "high" ? (sizes.high ?? sizes.default) : sizes.default,
  );
  return size === original
    ? copy("video_add.copying", { size })
    : copy("video_add.shrinking", { original, size });
}

/** What pressing the High quality switch does to the copy, with its sizes and who pays for them once the video is checked. */
export function highSwitchText(sizes: VideoSizes | undefined, options: QualityOptions): string {
  if (sizes?.high === undefined) {
    return options.quality === "high"
      ? copy("video_add.high_on_no_size")
      : copy("video_add.high_off_no_size");
  }
  const size = videoSize(sizes.default);
  const high = videoSize(sizes.high);
  const effect =
    options.quality === "high"
      ? copy("video_add.high_on", { size, high })
      : copy("video_add.high_off", { size, high });
  return `${effect} ${copy("video_add.high_cost")}`;
}

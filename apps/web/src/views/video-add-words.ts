import { LARGE_VIDEO_BYTES, VIDEO_LIMITS } from "@justus/core";
import type { VideoRow, VideoRowState } from "../add-video/video-rows";
import { copy } from "../copy/copy";
import { videoSize } from "../utils/video-words";
import type { VideoQuality, VideoReason, VideoSizes } from "../machines/video/add-video-machine";

type RowFacts = Pick<VideoRow, "state" | "reason" | "quality" | "sizes">;

const STATES: Readonly<
  Record<Exclude<VideoRowState, "notAdded">, (row: Pick<RowFacts, "quality" | "sizes">) => string>
> = {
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

function copyBytes(sizes: VideoSizes, options: QualityOptions): number {
  return options.quality === "high" ? (sizes.high ?? sizes.default) : sizes.default;
}

/** Whether the copy being made is so large that the person should know what it costs the others. */
export function isLargeCopy(row: RowFacts): boolean {
  const isOnItsWay = row.state !== "notAdded" && row.state !== "added";
  return isOnItsWay && row.sizes !== undefined && copyBytes(row.sizes, row) > LARGE_VIDEO_BYTES;
}

/** High is weighed only for a video filmed in more than HD, so the default copy of one is HD. */
function isMoreThanHd(sizes: VideoSizes): boolean {
  return sizes.high !== undefined || sizes.highTooLarge !== undefined;
}

/** What copy is being made. Where its quality has no name, its size stands beside the picked file's, so that nobody takes the copy for a larger file. */
function shrinkingText(sizes: VideoSizes, options: QualityOptions): string {
  const original = videoSize(sizes.original);
  const size = videoSize(copyBytes(sizes, options));
  if (options.quality === "high") return copy("video_add.making_full_hd", { size });
  if (isMoreThanHd(sizes)) return copy("video_add.making_hd", { size });
  return size === original
    ? copy("video_add.copying", { size })
    : copy("video_add.shrinking", { original, size });
}

/** What pressing the High quality switch does to the copy, with its sizes and who pays for them once the video is checked. */
export function highSwitchText(sizes: VideoSizes | undefined, options: QualityOptions): string {
  if (sizes?.highTooLarge !== undefined) {
    return copy("video_add.high_too_large", { high: videoSize(sizes.highTooLarge) });
  }
  if (sizes?.high === undefined) {
    return options.quality === "high"
      ? copy("video_add.high_on_no_size")
      : copy("video_add.high_off_no_size");
  }
  const effect =
    options.quality === "high"
      ? copy("video_add.high_on", { size: videoSize(sizes.default) })
      : copy("video_add.high_off", { high: videoSize(sizes.high) });
  return `${effect} ${copy("video_add.high_cost")}`;
}

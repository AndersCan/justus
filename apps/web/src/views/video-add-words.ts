import { VIDEO_LIMITS } from "@justus/core";
import type { VideoRow, VideoRowState } from "../add-video/video-rows";
import { type CopyId, copy } from "../copy/copy";
import type { VideoReason } from "../machines/video/add-video-machine";

const BYTES_PER_MB = 1_000_000;
const MS_PER_MINUTE = 60_000;

const STATES: Readonly<Record<Exclude<VideoRowState, "notAdded">, CopyId>> = {
  waitingForPhotos: "video_add.waiting_for_photos",
  waiting: "video_add.waiting",
  checking: "video_add.checking",
  shrinking: "video_add.shrinking",
  saving: "video_add.saving",
  restarting: "video_add.restarting",
  added: "video_add.added",
};

const REASONS: Readonly<Record<VideoReason, CopyId>> = {
  cannotRead: "video_add.cannot_read",
  cannotDecode: "video_add.cannot_decode",
  cannotEncode: "video_add.cannot_encode",
  cannotConvertHdr: "video_add.cannot_convert_hdr",
  cannotShrink: "video_add.cannot_shrink",
  soundLost: "video_add.sound_lost",
  tooLong: "video_add.too_long",
  tooBig: "video_add.too_big",
  noSpace: "video_add.no_space",
  alreadyThere: "video_add.already_there",
  writeFailed: "video_add.write_failed",
  interrupted: "video_add.interrupted",
  cancelled: "video_add.cancelled",
  closedWhileAdding: "video_add.closed_while_adding",
  addRightLost: "video_add.add_right_lost",
};

/** What the video is doing, or why it was not added and what to do next. */
export function videoStateText(row: Pick<VideoRow, "state" | "reason">): string {
  if (row.state !== "notAdded") {
    return copy(STATES[row.state]);
  }
  return copy(REASONS[row.reason ?? "writeFailed"], {
    minutes: VIDEO_LIMITS.durationMs / MS_PER_MINUTE,
    size: megabytes(VIDEO_LIMITS.bytes),
  });
}

export function megabytes(bytes: number): string {
  return copy("video_add.megabytes", { count: Math.max(1, Math.round(bytes / BYTES_PER_MB)) });
}

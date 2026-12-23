import type { LimitProblem, VideoEncoderErrorCode } from "@justus/core";
import type { VideoReason } from "../machines/video/add-video-machine";

/** Why a video was not added, for each way the encoder can fail. */
export const ENCODER_REASONS: Readonly<Record<VideoEncoderErrorCode, VideoReason>> = {
  unreadable: "cannotRead",
  "not-downloaded": "notDownloaded",
  "no-access": "noAccess",
  "too-long": "tooLong",
  "copy-protected": "copyProtected",
  "unsupported-source": "cannotDecode",
  "cannot-encode": "cannotEncode",
  "cannot-convert-hdr": "cannotConvertHdr",
  "sound-would-be-lost": "soundLost",
  "no-space": "noSpace",
  interrupted: "interrupted",
  cancelled: "cancelled",
  // A job that would not stop in time still holds the encoder; trying again later works.
  busy: "interrupted",
  failed: "cannotShrink",
};

export const LIMIT_REASONS: Readonly<Record<LimitProblem, VideoReason>> = {
  "too-long": "tooLong",
  "too-big": "tooBig",
};

const SAVE_REASONS = new Map<string, VideoReason>([
  ["justus.photos/video-duplicate", "alreadyThere"],
  ["justus.photos/video-no-space", "noSpace"],
  ["justus.photos/video-too-big", "tooBig"],
  ["justus.photos/video-larger-than-source", "cannotShrink"],
  ["justus.photos/unsupported-format", "cannotShrink"],
  ["justus.photos/video-damaged", "cannotRead"],
  ["justus.photos/not-a-member", "addRightLost"],
  ["justus.photos/handover-refused", "addRightLost"],
  ["justus.photos/folder-not-found", "addRightLost"],
  ["justus.photos/no-active-folder", "addRightLost"],
  ["justus.photos/request-cancelled", "cancelled"],
]);

/** Why a video was not added, from the code the backend refused the save with. */
export function saveReason(code: string | undefined): VideoReason {
  return SAVE_REASONS.get(code ?? "") ?? "writeFailed";
}

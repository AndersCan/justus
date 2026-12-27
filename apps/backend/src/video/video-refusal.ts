import { CoreError } from "@ekrooh/bare/core";
import { errCode, errText } from "../p2p-log";
import { PhotoError } from "../photo-error.ts";
import { StoreLockedError } from "../ports/drive-store.ts";

/** Why a video was not added. */
export type VideoRefusalCode =
  | "off"
  | "no-right"
  | "handed-over"
  | "bad-request"
  | "bad-poster"
  | "too-big"
  | "larger-than-source"
  | "not-shareable"
  | "damaged"
  | "duplicate"
  | "no-space"
  | "store-locked"
  | "album-moved"
  | "cancelled"
  | "failed";

export interface VideoRefusal {
  kind: "refused";
  code: VideoRefusalCode;
  /** The broken rule or the thrown text. Never a file name. */
  detail?: string;
}

const WIRE_CODES: Record<VideoRefusalCode, CoreError["code"]> = {
  off: PhotoError.VIDEO_OFF,
  "no-right": PhotoError.NOT_A_MEMBER,
  "handed-over": PhotoError.HANDOVER_REFUSED,
  "bad-request": PhotoError.VIDEO_BAD_REQUEST,
  "bad-poster": PhotoError.VIDEO_BAD_POSTER,
  "too-big": PhotoError.VIDEO_TOO_BIG,
  "larger-than-source": PhotoError.VIDEO_LARGER_THAN_SOURCE,
  "not-shareable": PhotoError.UNSUPPORTED_FORMAT,
  damaged: PhotoError.VIDEO_DAMAGED,
  duplicate: PhotoError.VIDEO_DUPLICATE,
  "no-space": PhotoError.VIDEO_NO_SPACE,
  "store-locked": PhotoError.STORE_LOCKED,
  "album-moved": PhotoError.ALBUM_NOT_CHANGED,
  cancelled: PhotoError.REQUEST_CANCELLED,
  failed: PhotoError.VIDEO_FAILED,
};

export function refuse(code: VideoRefusalCode, options: { detail?: string } = {}): VideoRefusal {
  return { kind: "refused", code, ...options };
}

/** The error a caller outside the backend sees. The message ends with the broken rule, when there is one. */
export function toCoreError(refusal: VideoRefusal): CoreError {
  const message = refusal.detail ?? refusal.code;
  return new CoreError(WIRE_CODES[refusal.code], message);
}

/** The refusal for something that threw. */
export function refuseThrown(thrown: unknown): VideoRefusal {
  const code = thrown instanceof Error && "code" in thrown ? thrown.code : undefined;
  // The database under the drives gives no code, only the system's text.
  if (code === "ENOSPC" || /no space left/i.test(errText(thrown))) {
    return refuse("no-space");
  }
  if (thrown instanceof StoreLockedError) {
    return refuse("store-locked");
  }
  return refuse("failed", { detail: errCode(thrown) });
}

import { isVideoEncoderFailure, MAX_PICK, VIDEO_LIMITS } from "@justus/core";
import { currentAddVideo } from "../add-video/current-add-video";
import { copy } from "../copy/copy";
import { gateway } from "../gateway";
import type { AddSource } from "../machines/gallery-machine";
import { type SplitPick, splitPick } from "../utils/split-pick";
import { toast } from "./toast";

/** The album sheet may open at the same time, so such a toast stays long enough to be read after it. */
export const READ_AFTER_SHEET_MS = 10_000;

const NOTHING: SplitPick = { photos: [], videos: [] };

/** The phone's own picker, with photos and videos together. The page of `folderId` says so while the phone reads what was picked. */
export async function pickOnPhone(folderId: string): Promise<SplitPick> {
  const addVideo = currentAddVideo();
  function pick() {
    return gateway.media.pickMedia({
      limit: MAX_PICK,
      maxDurationMs: VIDEO_LIMITS.durationMs,
      photosOnly: addVideo === undefined,
    });
  }
  const [failure, result] = await (addVideo ? addVideo.whileReading(folderId, pick) : pick());
  if (result && isVideoEncoderFailure(result) && result.error === "busy") {
    toast(copy("gallery.still_adding_the_last_photos"));
    return NOTHING;
  }
  if (failure || !result || isVideoEncoderFailure(result)) {
    toast(copy("gallery.couldn_t_open_your_photos"));
    return NOTHING;
  }
  const { items, skipped = 0, leftOut = 0 } = result;
  const lines = [
    ...(skipped > 0 ? [skippedText(skipped)] : []),
    ...(leftOut > 0 ? [copy("add_photos.left_out", { limit: MAX_PICK, n: leftOut })] : []),
  ];
  if (lines.length > 0) {
    toast(lines.join(". "), { duration: READ_AFTER_SHEET_MS });
  }
  return splitPick(items);
}

/** The phone's camera. Undefined when the person took no photo, or once a toast said why there is none. */
export async function takePhoto(): Promise<AddSource | undefined> {
  const [failure, shot] = await gateway.media.capture();
  if (shot?.path) {
    return { ...shot, kind: "path" };
  }
  const reason = failure instanceof Error ? failure.message : "";
  if (reason === "Could not prepare the photo") {
    toast(skippedText(1));
  } else if (!reason.toLowerCase().includes("cancelled")) {
    toast(copy("gallery.couldn_t_use_the_camera"));
  }
  return undefined;
}

/** The toast for what a pick or a shared batch left out. */
export function skippedText(skipped: number): string {
  return skipped === 1
    ? copy("add_photos.1_photo_couldn_t_be")
    : copy("add_photos.photos_couldn_t_be_added", { failed: skipped });
}

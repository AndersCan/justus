import { isVideoEncoderFailure, MAX_PICK } from "@justus/core";
import { currentAddVideo } from "../add-video/current-add-video";
import { copy } from "../copy/copy";
import { gateway } from "../gateway";
import type { AddSource } from "../machines/photo-add-machine";
import { type SplitPick, splitPick } from "../utils/split-pick";
import { leftOutLines } from "./originals";
import { toast } from "./toast";

/** The album sheet may open at the same time, so such a toast stays long enough to be read after it. */
export const READ_AFTER_SHEET_MS = 10_000;

const NOTHING: SplitPick = { photos: [], videos: [] };

interface PickOnPhoneOptions {
  /** The album takes photos as they are. */
  originals: boolean;
}

/** The phone's own picker, with photos and videos together. The page of `folderId` says so while the phone reads what was picked. */
export async function pickOnPhone(
  folderId: string,
  options: PickOnPhoneOptions,
): Promise<SplitPick> {
  const addVideo = currentAddVideo();
  function pick() {
    return gateway.media.pickMedia({
      limit: MAX_PICK,
      photosOnly: addVideo === undefined,
      ...(options.originals ? { originals: true } : {}),
    });
  }
  const [failure, result] = await (addVideo ? addVideo.whileReading(folderId, pick) : pick());
  if (result && isVideoEncoderFailure(result) && result.error === "busy") {
    toast(copy("video_add.reading"));
    return NOTHING;
  }
  if (failure || !result || isVideoEncoderFailure(result)) {
    toast(copy("gallery.couldn_t_open_your_photos"));
    return NOTHING;
  }
  const { items, skipped = 0, leftOut = 0, tooLarge, noSpace } = result;
  const lines = [
    ...(skipped > 0 ? [skippedText(skipped)] : []),
    ...(leftOut > 0 ? [copy("add_photos.left_out", { limit: MAX_PICK, n: leftOut })] : []),
    ...leftOutLines({ tooLarge, noSpace }).map((line) => line.replace(/\.$/, "")),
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
    toast(copy("add_photos.taken_not_added"));
  } else if (!reason.toLowerCase().includes("cancelled")) {
    toast(copy("gallery.couldn_t_use_the_camera"));
  }
  return undefined;
}

/** The toast for what a pick or a shared batch left out. */
export function skippedText(skipped: number): string {
  return copy("add_photos.picked_not_added", { skipped });
}

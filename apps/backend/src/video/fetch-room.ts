import { VIDEO_LIMITS } from "@justus/core";
import { SPARE_BYTES } from "../albums/move-space";
import type { P2pLog } from "../p2p-log";
import type { Drive } from "../ports/drive-store";
import { isTimeout } from "../ports/drive-timeout";

/**
 * What a video that is already being fetched leaves free: part of the spare space, never all of it, so that
 * several videos played in turn cannot fill the phone.
 */
const RUNNING_SPARE_BYTES = SPARE_BYTES / 2;

/** Why a video is not sent, because sending it fetches it. */
export type NotSent = "tooLarge" | "noSpace";

export interface FetchRoomOptions {
  drive: Pick<Drive, "bytesHere">;
  path: string;
  /** Length of the stored file, not what its record says. */
  size: number;
  /** The largest video to fetch; unset: the limit for adding one. */
  limitBytes?: number;
  /** Free bytes where the drives are stored; undefined when the phone does not say. */
  freeBytes: () => number | undefined;
  /** The video was let in before and is still being fetched, so it may use part of the spare space. */
  isRunning: boolean;
  log: P2pLog;
}

/**
 * What counts as missing when the drive does not say in time what is here. A new video asks for room for all
 * of it: too much, never too little. A running one had its room when it started, so it ends only when the
 * spare space is being used up.
 */
function missingWhenUnknown(options: FetchRoomOptions): number {
  return options.isRunning ? 0 : options.size;
}

/**
 * Why this phone may not fetch another person's video, if it may not. Playing keeps every byte of it, so it
 * follows the rules for adding one: the same size limit, and the same space left free when it starts.
 */
export async function whyNotFetchVideo(options: FetchRoomOptions): Promise<NotSent | undefined> {
  const { drive, path, size, freeBytes, isRunning, log } = options;
  if (size > (options.limitBytes ?? VIDEO_LIMITS.bytes)) {
    log("video.notFetched", { why: "too-big", bytes: size });
    return "tooLarge";
  }
  const here = await drive.bytesHere(path).catch((thrown: unknown) => {
    if (isTimeout(thrown)) return undefined;
    throw thrown;
  });
  if (here !== undefined && here >= size) return undefined;
  const missing = here === undefined ? missingWhenUnknown(options) : size - here;
  const free = freeBytes();
  const needed = missing + (isRunning ? RUNNING_SPARE_BYTES : SPARE_BYTES);
  if (free === undefined || free >= needed) return undefined;
  log("video.notFetched", { why: "no-space", bytes: size, missing });
  return "noSpace";
}

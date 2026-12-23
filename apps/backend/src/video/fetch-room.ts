import { VIDEO_LIMITS } from "@justus/core";
import { SPARE_BYTES } from "../albums/move-space";
import type { P2pLog } from "../p2p-log";
import type { Drive } from "../ports/drive-store";

export interface FetchRoomOptions {
  drive: Pick<Drive, "bytesHere">;
  path: string;
  /** Length of the stored file, not what its record says. */
  size: number;
  /** The largest video to fetch; unset: the limit for adding one. */
  limitBytes?: number;
  /** Free bytes where the drives are stored; undefined when the phone does not say. */
  freeBytes: () => number | undefined;
  log: P2pLog;
}

/**
 * Whether this phone may fetch another person's video. Playing keeps every byte of it, so it
 * follows the rules for adding one: the same size limit, and the same space left free.
 */
export async function mayFetchVideo(options: FetchRoomOptions): Promise<boolean> {
  const { drive, path, size, limitBytes = VIDEO_LIMITS.bytes, freeBytes, log } = options;
  if (size > limitBytes) {
    log("video.notFetched", { why: "too-big", bytes: size });
    return false;
  }
  const missing = size - (await drive.bytesHere(path));
  if (missing <= 0) return true;
  const free = freeBytes();
  if (free === undefined || free >= missing + SPARE_BYTES) return true;
  log("video.notFetched", { why: "no-space", bytes: size, missing });
  return false;
}

import { VIDEO_LIMITS } from "./profiles";

/** What a saved video names as its encoder when its streams were copied, not encoded again. */
export const COPY_ENCODER = "copy";

/**
 * A copy has the same pictures and sound as its source but an index of its own, and the one in the
 * source can be smaller: by 2 kB for two minutes of a compact MP4, and by 9 kB for half a minute of
 * Matroska, which Android copies too. That is 300 bytes a second, so a two-hundredth covers a video of
 * 0.5 Mbit/s and up, and the fixed part a short one.
 */
const INDEX_SHARE = 0.005;
const INDEX_BYTES = 4096;

export interface CopySource {
  sourceBytes: number;
}

/**
 * Whether a finished copy is kept: within the upload limit, and larger than its source by no more than
 * an index. Only for a copy: an encode larger than its source has no use, see `judgeEncode`.
 */
export function fitsAsCopy(copyBytes: number, source: CopySource): boolean {
  const most = source.sourceBytes + source.sourceBytes * INDEX_SHARE + INDEX_BYTES;
  return copyBytes <= Math.min(most, VIDEO_LIMITS.bytes);
}

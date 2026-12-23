import { VIDEO_LIMITS } from "./profiles";

/** What a saved video names as its encoder when its streams were copied, not encoded again. */
export const COPY_ENCODER = "copy";

/**
 * A copy has the same pictures and sound as its source but an index of its own, of about 13 bytes for
 * each picture and each piece of sound: up to 1 kB a second. The index in the source can be smaller,
 * as in Matroska. A hundredth covers that for a video of 0.8 Mbit/s and up, the fixed part a short one.
 */
const INDEX_SHARE = 0.01;
const INDEX_BYTES = 16_384;

export interface CopySource {
  sourceBytes: number;
}

/**
 * Whether a finished copy is kept: within the upload limit, and larger than its source by no more than
 * an index. Only for a copy: an encode larger than its source has no use, see `judgeEncode`.
 */
export function fitsAsCopy(copyBytes: number, source: CopySource): boolean {
  const most = source.sourceBytes * (1 + INDEX_SHARE) + INDEX_BYTES;
  return copyBytes <= Math.min(most, VIDEO_LIMITS.bytes);
}

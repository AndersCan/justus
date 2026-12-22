const MIN_SHORTFALL_MS = 500;
const SHORTFALL_SHARE = 0.02;

export interface PromisedLength {
  promisedMs: number;
}

/**
 * Whether a video lost footage on the way. A dropped last frame, padding in the sound and rounded
 * times also make one shorter, by less than this.
 */
export function isShorter(durationMs: number, promise: PromisedLength): boolean {
  const { promisedMs } = promise;
  return promisedMs - durationMs > Math.max(MIN_SHORTFALL_MS, promisedMs * SHORTFALL_SHARE);
}

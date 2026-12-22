export type FrameCap = (timestampSeconds: number) => boolean;

/**
 * Keeps about `maxFps` frames a second. A frame a little early still counts, so
 * camera jitter does not drop frames.
 */
export function createFrameCap(maxFps: number): FrameCap {
  if (!(maxFps > 0) || !Number.isFinite(maxFps)) {
    throw new RangeError("maxFps must be a positive number");
  }
  const interval = 1 / maxFps;
  const tolerance = interval / 4;
  let due = 0;
  return (timestampSeconds) => {
    if (timestampSeconds < due - tolerance) {
      return false;
    }
    // Catch up to the frame in hand, so a long gap does not keep the cap behind.
    due = Math.max(due, timestampSeconds - tolerance) + interval;
    return true;
  };
}

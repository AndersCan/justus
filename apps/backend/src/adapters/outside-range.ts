/** A half-open byte range `[from, to)` of the drive's blob. */
export type BlobRange = [number, number];

/** The parts of `range` that no range in `live` covers, in order. Empty when `live` covers all of it. */
export function outside(range: BlobRange, live: readonly BlobRange[]): BlobRange[] {
  const [from, to] = range;
  const cuts = live.filter(([a, b]) => b > from && a < to).sort((x, y) => x[0] - y[0]);
  const pieces: BlobRange[] = [];
  let at = from;
  for (const [a, b] of cuts) {
    if (a > at) pieces.push([at, a]);
    at = Math.max(at, b);
  }
  if (at < to) pieces.push([at, to]);
  return pieces;
}

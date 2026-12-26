const BYTES_PER_MEGABYTE = 1_000_000;
const MIN_BYTES_PER_SECOND = 100_000;

/** Megabytes per second as the number a person reads: whole from 10 up, one decimal below. Under 100,000 bytes a second there is nothing worth showing. */
export function speedMegabytes(bytesPerSecond: number): string | undefined {
  if (!(bytesPerSecond >= MIN_BYTES_PER_SECOND)) return undefined;
  const megabytes = bytesPerSecond / BYTES_PER_MEGABYTE;
  if (megabytes >= 9.95) return String(Math.round(megabytes));
  return megabytes.toFixed(1);
}

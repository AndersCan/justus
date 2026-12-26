const BYTES_PER_MEGABYTE = 1_000_000;
/** The backend's number is not exact below this (MAX_GAP_MS in download-speed.ts), and nobody admires it. */
const MIN_BYTES_PER_SECOND = 400_000;

/** Megabytes per second as the number a person reads: whole from 10 up, one decimal below. Undefined for a slow connection. */
export function speedMegabytes(bytesPerSecond: number): string | undefined {
  if (!(bytesPerSecond >= MIN_BYTES_PER_SECOND)) return undefined;
  const megabytes = bytesPerSecond / BYTES_PER_MEGABYTE;
  if (megabytes >= 9.95) return String(Math.round(megabytes));
  return megabytes.toFixed(1);
}

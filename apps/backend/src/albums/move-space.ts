/** Free space left alone on top of what is stored, so the phone does not end full. */
export const SPARE_BYTES = 64 * 1024 * 1024;

/** Free bytes for this app on the disk that holds `dir`; undefined when it cannot be read. */
export function freeBytesIn(
  fs: { statfsSync(path: string): { bavail: number | bigint; bsize: number | bigint } },
  dir: string,
): number | undefined {
  try {
    const stat = fs.statfsSync(dir);
    const bytes = Number(stat.bavail) * Number(stat.bsize);
    return Number.isFinite(bytes) ? bytes : undefined;
  } catch {
    return undefined;
  }
}

/** Other people's drives of an album put away, found by the album keys saved with it: cleared only when a key proves them. */
import type { DriveStore, StoredDrive } from "../ports/drive-store";

export interface GoneDrivesJob {
  /** The album's keys as hex, newest first. */
  albumKeys: string[];
  /** Drive keys never purged: the album's share key, this phone's own drives of other albums. */
  keep: ReadonlySet<string>;
  /** True when the album is on this phone again. Asked at the start and before each purge. */
  joinedAgain(): boolean;
}

export type GoneDrivesOutcome = "cleared" | "joined" | "failed";

/**
 * The saved record to flag once its drives are cleared: the one with the same id and kind as `gone`, which the pass
 * may have replaced (a pass-on rewrite) or removed meanwhile (dismissed, left, or joined). None when removed.
 */
export function savedRecordFor<T extends { id: string; kind: string }>(
  saved: readonly T[],
  gone: T,
): T | undefined {
  return saved.find((g) => g.id === gone.id && g.kind === gone.kind);
}

type Listed = { ok: true; drives: StoredDrive[] } | { ok: false };
type Purged = { ok: true } | { ok: false };

/**
 * "cleared": every drive found is purged. "joined": the album came back, nothing more is purged. "failed": the disk
 * could not be read or a purge failed; the next start tries again. Never rejects.
 */
export async function clearGoneDrives(
  drives: Pick<DriveStore, "drivesUnder" | "purge">,
  job: GoneDrivesJob,
): Promise<GoneDrivesOutcome> {
  if (job.joinedAgain()) return "joined";
  const found = new Map<string, Uint8Array>();
  for (const hex of job.albumKeys) {
    const albumKey = Buffer.from(hex, "hex");
    const listed: Listed = await drives.drivesUnder(albumKey).then(
      (list): Listed => ({ ok: true, drives: list }),
      (): Listed => ({ ok: false }),
    );
    if (!listed.ok) return "failed";
    for (const { key, isOwn } of listed.drives) {
      if (!isOwn && !job.keep.has(key)) found.set(key, albumKey);
    }
  }
  let failed = false;
  for (const [key, albumKey] of found) {
    if (job.joinedAgain()) return "joined";
    const purged: Purged = await drives.purge(key, { albumKey }).then(
      (): Purged => ({ ok: true }),
      (): Purged => ({ ok: false }),
    );
    if (!purged.ok) failed = true;
  }
  return failed ? "failed" : "cleared";
}

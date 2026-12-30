/** The drives an album left behind when an earlier version moved it to a new key, and the copies made of them. */
import { COPY_STALL_MS } from "../drive-copy";
import { errText } from "../p2p-log.ts";
import type { Drive, DriveEntry } from "../ports/drive-store";
import type { AlbumResult } from "./albums";
import { PHOTO_DIRS } from "./lifecycle";

/**
 * Deletes this device's copy of the bytes of the photos and thumbnails on `from`, an album
 * drive the album moved away from. Entries and every other file stay readable. With `copiedTo`,
 * only files it holds too (same path and size, same sha256 when both carry one). Lists only
 * what is on this device, never waiting for a peer. Safe to run again.
 */
export async function clearMovedPhotos(
  from: Drive,
  options?: { copiedTo?: Drive },
): Promise<AlbumResult<number>> {
  let cleared = 0;
  try {
    for (const dir of PHOTO_DIRS) {
      const kept = new Map<string, DriveEntry>();
      if (options?.copiedTo) {
        for await (const entry of options.copiedTo.list(dir, { wait: false })) {
          kept.set(entry.path, entry);
        }
      }
      const paths: string[] = [];
      for await (const entry of from.list(dir, { wait: false })) {
        const copy = kept.get(entry.path);
        const wantHash = entry.metadata.sha256;
        const sameHash = wantHash === undefined || copy?.metadata.sha256 === wantHash;
        if (options?.copiedTo && (copy?.size !== entry.size || !sameHash)) continue;
        paths.push(entry.path);
      }
      for (const path of paths) {
        await from.clear(path);
        cleared++;
      }
    }
    return [null, cleared];
  } catch (thrown: unknown) {
    return [{ kind: "clear-failed", message: errText(thrown) }, null];
  }
}

/** The id a photo path carries: `/photos/<id>.<ext>` or `/thumbs/<id>.jpg`. */
export function idOfPath(path: string): string {
  const base = path.slice(path.lastIndexOf("/") + 1);
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(0, dot) : base;
}

/** A Collaborator's phone moving with the album: copies its own photos and
 * thumbnails onto its new drive, leaving out the ones the album removed (their
 * ids in `removedIds`). Existing paths of the same size are skipped, so a run
 * cut short can be repeated. */
export async function copyOwnEntries(
  from: Drive,
  to: Drive,
  removedIds: ReadonlySet<string>,
): Promise<number> {
  let copied = 0;
  for (const dir of ["/photos", "/thumbs"]) {
    const have = new Map<string, number>();
    for await (const entry of to.list(dir)) have.set(entry.path, entry.size);
    for await (const entry of from.list(dir)) {
      if (removedIds.has(idOfPath(entry.path))) continue;
      if (have.get(entry.path) === entry.size) continue;
      const copy = await from.copyTo(entry.path, to, { timeoutMs: COPY_STALL_MS });
      if (copy !== "copied") throw new Error(`follow: cannot read ${entry.path}`);
      if (dir === "/photos") copied++;
    }
  }
  return copied;
}

interface HoldsAllOptions {
  /** The drive whose photos must all be there. */
  of: Drive;
  /** Ids of photos deleted since; those may be missing. */
  deleted: ReadonlySet<string>;
}

/** Whether `drive` lists every photo and small copy of another drive that nobody deleted: same path, same size. */
export async function holdsAllPhotos(drive: Drive, options: HoldsAllOptions): Promise<boolean> {
  for (const dir of PHOTO_DIRS) {
    const sizes = new Map<string, number>();
    for await (const entry of drive.list(dir)) sizes.set(entry.path, entry.size);
    for await (const entry of options.of.list(dir)) {
      if (options.deleted.has(idOfPath(entry.path))) continue;
      if (sizes.get(entry.path) !== entry.size) return false;
    }
  }
  return true;
}

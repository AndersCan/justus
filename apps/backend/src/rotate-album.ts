/**
 * Copies an album's own photos onto its new drive (key rotation, saved state
 * 1 → 2). Delete this file and `migrateFromV1` in photo-store.ts once no
 * version 1 state is left to open.
 */
import { COPY_STALL_MS } from "./drive-copy";
import type { Drive, DriveEntry } from "./ports/drive-store";

const COPIED_DIRS = ["/photos", "/thumbs"];

export async function entriesIn(drive: Drive, dir: string): Promise<Map<string, DriveEntry>> {
  const out = new Map<string, DriveEntry>();
  for await (const entry of drive.list(dir)) out.set(entry.path, entry);
  return out;
}

/** The two drives of `copyListed`. */
export interface CopyListedOptions {
  from: Drive;
  to: Drive;
}

/**
 * Copies one listed file, or gives "deleted" when it was deleted since it was listed: its bytes
 * go first, so the copy may fail or time out on it rather than find it missing.
 */
export async function copyListed(
  entry: DriveEntry,
  options: CopyListedOptions,
): Promise<"copied" | "deleted"> {
  const { from, to } = options;
  const { path } = entry;
  let failure: unknown;
  try {
    const copy = await from.copyTo(path, to, { timeoutMs: COPY_STALL_MS });
    if (copy === "copied") return "copied";
    failure = new Error(`rotate: cannot read ${path}`);
  } catch (thrown: unknown) {
    failure = thrown;
  }
  const dir = path.slice(0, path.lastIndexOf("/"));
  if ((await entriesIn(from, dir)).has(path)) throw failure;
  return "deleted";
}

/** Copies the photos and thumbnails `from` lists now. Files added or deleted while it runs do not fail it. */
export async function copyAlbumEntries(
  from: Drive,
  to: Drive,
): Promise<{ photos: number; thumbs: number }> {
  const counts = { photos: 0, thumbs: 0 };
  const listed = new Set<string>();
  for (const dir of COPIED_DIRS) {
    const have = await entriesIn(to, dir);
    for (const entry of (await entriesIn(from, dir)).values()) {
      if (have.get(entry.path)?.size !== entry.size) {
        const copy = await copyListed(entry, { from, to });
        if (copy === "deleted") continue;
      }
      listed.add(entry.path);
      if (dir === "/photos") counts.photos++;
      else counts.thumbs++;
    }
  }
  const copied = await entriesIn(to, "/photos");
  const missing: string[] = [];
  for (const a of (await entriesIn(from, "/photos")).values()) {
    if (!listed.has(a.path)) continue;
    const b = copied.get(a.path);
    const wantHash = a.metadata.sha256;
    const sameHash = wantHash === undefined || b?.metadata.sha256 === wantHash;
    if (!b || b.size !== a.size || !sameHash) missing.push(a.path);
  }
  if (missing.length > 0) {
    throw new Error(`rotate: copy incomplete ${missing.length} of ${counts.photos}`);
  }
  return counts;
}

const DEVICE = "/device.json";
const FOLDER = "/folder.json";
const REQUESTS = "/requests.json";

interface PendingClear {
  resume: boolean;
  /** Saves that the clear started; false when that could not be saved. */
  markPending: () => boolean;
}

/**
 * The identity drive held a pre-#195 album: delete every file but /device.json
 * and the phone's own /requests.json outbox, then keep only /device.json so no
 * older version of the drive gives back a photo or a member list, and put the
 * outbox back after. Runs when /folder.json is listed or `resume` is set; the
 * caller keeps `resume` true (saved by `markPending`, called before the first
 * delete) until this returns without an error, so a run that stopped partway
 * is finished next time. The outbox is put back on every exit after the deletes.
 */
export async function clearOldAlbumOffIdentity(
  identity: Drive,
  pending: PendingClear,
): Promise<[Error, null] | [null, "nothing" | "cleared"]> {
  let requests: Uint8Array | undefined;
  let deleted = false;
  try {
    const paths = [...(await entriesIn(identity, "/")).keys()];
    if (!pending.resume && !paths.includes(FOLDER)) return [null, "nothing"];
    const device = await identity.readBytes(DEVICE);
    if (!device) return [new Error("clear: cannot read /device.json"), null];
    requests = paths.includes(REQUESTS) ? await identity.readBytes(REQUESTS) : undefined;
    // Without that save the file may still name the album on this drive: the next start tries again.
    if (!pending.markPending()) return [new Error("clear: the state is not saved"), null];
    deleted = true;
    for (const path of paths) {
      if (path !== DEVICE) await identity.del(path);
    }
    await identity.put(DEVICE, device);
    const [keepErr, kept] = await identity.keepOnly(DEVICE);
    if (keepErr) return [keepErr, null];
    if (!kept.olderVersionsCleared) {
      return [new Error("clear: older versions of the identity drive remain"), null];
    }
    return [null, "cleared"];
  } catch (e) {
    return [e instanceof Error ? e : new Error(String(e)), null];
  } finally {
    if (deleted && requests) {
      try {
        await identity.put(REQUESTS, requests);
      } catch {
        // best effort: if this fails the ask outbox is lost, and asks are filed again
      }
    }
  }
}

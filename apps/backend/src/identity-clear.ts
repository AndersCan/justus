/** Takes the files of an album off the identity drive: before v0.2.5 the first album of a phone was on it. */
import type { Drive, DriveEntry } from "./ports/drive-store";

export async function entriesIn(drive: Drive, dir: string): Promise<Map<string, DriveEntry>> {
  const out = new Map<string, DriveEntry>();
  for await (const entry of drive.list(dir)) out.set(entry.path, entry);
  return out;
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

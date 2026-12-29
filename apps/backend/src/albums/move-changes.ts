/**
 * Carries over what changed on an album's own drive while its photos were copied to a new one:
 * photos added since are copied, photos deleted since are deleted there too. The copy can take
 * minutes, so adding and deleting go on meanwhile, and only the last short pass runs while they wait.
 */
import type { Drive, DriveStore } from "../ports/drive-store";
import { type EarlierEntry, parseRemoved } from "../membership/records";
import { MAX_REMOVED_BYTES, readRecord } from "../membership/join.ts";
import { errText, type P2pLog } from "../p2p-log.ts";
import { copyFormer, copyHeld } from "../photos/holders";
import { copyListed, entriesIn } from "../rotate-album";
import type { AlbumResult } from "./albums";
import { PHOTO_DIRS } from "./lifecycle";
import { idOfPath, removedOn } from "./move";

const REMOVED_PATH = "/removed.json";

/** The new copy of an earlier Admin's drive. */
export interface EarlierAdminCopy {
  from: string;
  to: string;
}

export interface CarryOverOptions {
  /** The album's own drive the copy was made from. Only read. */
  from: Drive;
  /** The new drive. Nobody reads it yet. */
  to: Drive;
  /** The drives the moved album lists: a delete on any other one means nothing to it. */
  earlier: readonly EarlierEntry[];
  copies: readonly EarlierAdminCopy[];
  /** The key the new drives open with. */
  albumKey?: Uint8Array;
}

/** Runs again until nothing is left to carry over, so the pass that adding and deleting wait for is short. */
const MAX_OPEN_PASSES = 5;

type CarryPorts = { drives: DriveStore; log: P2pLog };

/** Deletes a file and this device's copy of its bytes. */
async function drop(drive: Drive, path: string): Promise<void> {
  await drive.clear(path);
  await drive.del(path);
}

async function carryPhotos(from: Drive, to: Drive): Promise<number> {
  let changed = 0;
  for (const dir of PHOTO_DIRS) {
    const source = await entriesIn(from, dir);
    const have = await entriesIn(to, dir);
    for (const path of have.keys()) {
      if (source.has(path)) continue;
      await drop(to, path);
      changed++;
    }
    for (const [path, entry] of source) {
      const copy = have.get(path);
      const sameBytes = copy?.size === entry.size && copy.metadata.sha256 === entry.metadata.sha256;
      if (sameBytes) continue;
      await copyListed(entry, { from, to });
      changed++;
    }
  }
  return changed;
}

/** Carries over the deletes the Admin made on other people's drives. */
async function carryRemoved(ports: CarryPorts, options: CarryOverOptions): Promise<number> {
  const { drives, log } = ports;
  const { from, to, earlier, copies, albumKey } = options;
  const all = parseRemoved(
    await readRecord(from, { path: REMOVED_PATH, log, maxBytes: MAX_REMOVED_BYTES }),
  );
  let changed = 0;
  for (const copy of copies) {
    const removedIds = removedOn(all, copy.from);
    if (removedIds.size === 0) continue;
    const [openErr, drive] = await drives.open(copy.to, { timeoutMs: 5_000, albumKey });
    if (openErr) throw openErr;
    try {
      for (const dir of PHOTO_DIRS) {
        for (const path of (await entriesIn(drive, dir)).keys()) {
          if (!removedIds.has(idOfPath(path))) continue;
          await drop(drive, path);
          changed++;
        }
      }
    } finally {
      await drives.release(drive).catch(() => {});
    }
  }
  const listed = new Set(earlier.map((entry) => entry.key));
  const known = parseRemoved(
    await readRecord(to, { path: REMOVED_PATH, log, maxBytes: MAX_REMOVED_BYTES }),
  );
  const added = Object.entries(all).filter(
    ([id]) => listed.has(id.split(":")[0]) && known[id] === undefined,
  );
  if (added.length === 0) return changed;
  const removed = { ...known, ...Object.fromEntries(added) };
  await to.put(REMOVED_PATH, Buffer.from(JSON.stringify({ version: 1, removed })));
  return changed + added.length;
}

/** One pass; gives how many changes it carried over. */
export async function carryOverChanges(
  ports: CarryPorts,
  options: CarryOverOptions,
): Promise<AlbumResult<number>> {
  const { from, to } = options;
  try {
    const changed = (await carryPhotos(from, to)) + (await carryRemoved(ports, options));
    await copyHeld(from, to);
    await copyFormer(from, to);
    return [null, changed];
  } catch (thrown: unknown) {
    return [{ kind: "copy-incomplete", message: errText(thrown) }, null];
  }
}

/** Passes made while photos are still added and deleted, until one finds nothing new. */
export async function catchUpChanges(
  ports: CarryPorts,
  options: CarryOverOptions,
): Promise<AlbumResult<true>> {
  for (let pass = 0; pass < MAX_OPEN_PASSES; pass++) {
    const [carryErr, changed] = await carryOverChanges(ports, options);
    if (carryErr) return [carryErr, null];
    if (changed === 0) break;
  }
  return [null, true];
}

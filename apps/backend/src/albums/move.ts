/**
 * Moves an album to new drives under a new album key, after a Remove or once for an album from
 * before album keys: a new own drive with the Admin's photos, every remaining person's old drive
 * a source in `/earlier.json`. Writes nothing to the old drive; `clearMovedPhotos` deletes this
 * device's copy of its photo bytes once the move is saved. Ports and records only.
 */
import type { Drive, DriveEntry, DriveStore } from "../ports/drive-store";
import {
  type AlbumKey,
  type EarlierEntry,
  type EarlierFile,
  MAX_EARLIER_ENTRIES,
  parseRemoved,
  type RegistryFile,
  type ViewersFile,
} from "../membership/records";
import { copyFormer, copyHeld } from "../photos/holders";
import { missingMoveSpace } from "./move-space";
import { copyAlbumEntries, copyListed } from "../rotate-album";
import type { AlbumPorts, AlbumResult } from "./albums";
import { errText, type P2pLog } from "../p2p-log.ts";
import { readRecord } from "../membership/join.ts";
import { PHOTO_DIRS } from "./lifecycle";

/** How many earlier drives one album lists. */
export const MAX_EARLIER = MAX_EARLIER_ENTRIES;

/** What an album this device started takes on when it moves because someone was removed. */
export type MovedAlbum = {
  shareKey: string;
  driveKey: string;
  invite: { code: string };
  earlier: EarlierEntry[];
  moves: number;
  /** The drives of the Admins before this phone, after the move: each a copy on a drive of its own, or the original when the copy was incomplete. */
  earlierAdmins: string[];
};

/** How long the next part of an earlier Admin's photo list, or of a photo, is waited for before the original stays a source. */
const EARLIER_ADMIN_COPY_MS = 5_000;

/** What `moveAlbum` needs to move the album to its new drives. */
export interface MoveAlbumOptions {
  record: { id: string; name: string; moves?: number; earlier?: EarlierEntry[] };
  /** The album's current own drive. Only read. */
  oldDrive: Drive;
  /** Collaborators and Viewers who stay, the removed person already out of both. */
  remaining: { members: RegistryFile["members"]; viewers: ViewersFile["viewers"] };
  /** The person removed; absent when an album from before album keys moves to its first key, since nobody was removed. */
  removedKey?: string;
  device: (driveKey: string) => Promise<Uint8Array>;
  inviteCode: string;
  /** Drives of the Admins before this phone, whose photos move to a drive of their own. */
  earlierAdmins?: { drive: Drive }[];
  /** The key the album's drives use now; the remaining people's drives were opened with it, so their earlier entries name it. Absent for a plain album. */
  albumKey?: AlbumKey;
  /** The fresh key the new drives open with. Required when `albumKey` is set: an encrypted album never moves under the key it had. */
  newKey?: AlbumKey;
  /** The album's keyring drive key, kept in the new `/folder.json`. */
  keyring?: string;
  /** Free bytes where the drives are stored. Without it, or when it gives undefined, the move starts unchecked. */
  freeBytes?: () => number | undefined;
  /** Told the keys of the new drives before the first one is opened. A throw stops the move. */
  onTargets?: (driveKeys: string[]) => void;
}

/** The ids `removed` ("<driveKey>:<id>" keys) names on one drive. */
export function removedOn(
  removed: Readonly<Record<string, unknown>>,
  driveKey: string,
): Set<string> {
  const prefix = `${driveKey}:`;
  const named = Object.keys(removed).filter((key) => key.startsWith(prefix));
  return new Set(named.map((key) => key.slice(prefix.length)));
}

/** "no-space" when the phone lacks the room for the copies {@link moveAlbum} makes. */
export async function checkMoveSpace(
  options: Pick<MoveAlbumOptions, "oldDrive" | "earlierAdmins" | "freeBytes"> & { log: P2pLog },
): Promise<AlbumResult<true>> {
  const { oldDrive, earlierAdmins = [], freeBytes, log } = options;
  if (!freeBytes) return [null, true];
  const removed = parseRemoved(await readRecord(oldDrive, { path: "/removed.json", log }));
  const missing = await missingMoveSpace({
    sources: [
      { drive: oldDrive },
      ...earlierAdmins.map(({ drive }) => ({ drive, without: removedOn(removed, drive.key) })),
    ],
    freeBytes,
  });
  if (!missing) return [null, true];
  // The app shows its "out of space" text for a message that says the disk is full.
  const message = `disk full: the copy needs ${missing.neededBytes} bytes, ${missing.freeBytes} are free`;
  return [{ kind: "no-space", message, ...missing }, null];
}

export async function moveAlbum(
  ports: Pick<AlbumPorts, "log"> & { drives: DriveStore },
  options: MoveAlbumOptions,
): Promise<AlbumResult<MovedAlbum>> {
  const { drives, log } = ports;
  const { record, oldDrive, remaining, removedKey, device, inviteCode, albumKey, newKey, keyring } =
    options;
  const newKeyIsFresh =
    newKey !== undefined &&
    albumKey !== undefined &&
    newKey.id !== albumKey.id &&
    newKey.key !== albumKey.key;
  const encryptedWithoutFreshKey = albumKey !== undefined && !newKeyIsFresh;
  if (encryptedWithoutFreshKey) {
    return [{ kind: "rotate-failed", message: "an encrypted album moves only to a new key" }, null];
  }
  const pastAdmins = options.earlierAdmins ?? [];
  const moves = (record.moves ?? 0) + 1;
  const openKey = newKey ? { albumKey: Buffer.from(newKey.key, "hex") } : {};
  // The namespace names the key: a move cut short and run again under another fresh key never writes into a drive the first key wrote.
  const namespace = newKey
    ? `folder/${record.id}/m${moves}-${newKey.id}`
    : `folder/${record.id}/m${moves}`;
  const namespaces = [namespace, ...pastAdmins.map((_, i) => `${namespace}/a${i}`)];
  let fresh: Drive | null = null;
  let failed = true;
  const opened: string[] = [];
  /** Opened with its key first: only then does the drive know where its photos are. */
  async function deleteTarget(name: string): Promise<void> {
    try {
      const { key } = await drives.openOwn(name, openKey);
      await drives.purge(key);
    } catch (thrown: unknown) {
      log("error", { where: "move.purge", folder: record.id.slice(0, 8), err: errText(thrown) });
    }
  }
  try {
    const [spaceError] = await checkMoveSpace({ ...options, log });
    if (spaceError) return [spaceError, null];
    options.onTargets?.(await Promise.all(namespaces.map((ns) => drives.keyOf(ns))));
    const target = await drives.openOwn(namespace, openKey);
    fresh = target;
    opened.push(namespace);
    await copyAlbumEntries(oldDrive, target);
    await copyHeld(oldDrive, target);
    await copyFormer(oldDrive, target);

    const removedAll = parseRemoved(await readRecord(oldDrive, { path: "/removed.json", log }));
    const adminKeys: string[] = [];
    const copies = new Map<string, string>();
    for (const [i, past] of pastAdmins.entries()) {
      const removedIds = removedOn(removedAll, past.drive.key);
      const copyName = namespaces[i + 1];
      const copy = await drives.openOwn(copyName, openKey);
      opened.push(copyName);
      try {
        const [copyErr] = await copyEarlierAdmin(past.drive, copy, removedIds);
        if (copyErr) {
          adminKeys.push(past.drive.key);
          // Her own drive stays a source, so the part that was copied is of no use.
          await deleteTarget(copyName);
          continue;
        }
        adminKeys.push(copy.key);
        copies.set(past.drive.key, copy.key);
      } finally {
        await drives.release(copy).catch(() => {});
      }
    }

    const sources = new Map<string, EarlierEntry>();
    // A copy was opened with the new key; the remaining members' and viewers' drives still use the old one.
    const newKeyId = newKey ? { keyId: newKey.id } : {};
    const oldKeyId = albumKey ? { keyId: albumKey.id } : {};
    for (const e of record.earlier ?? []) {
      const copied = copies.get(e.key);
      const keyId =
        copied !== undefined ? newKeyId : e.keyId === undefined ? {} : { keyId: e.keyId };
      sources.set(copied ?? e.key, { key: copied ?? e.key, name: e.name, ...keyId });
    }
    for (const m of Object.values(remaining.members)) {
      sources.set(m.key, { key: m.key, name: m.name, ...oldKeyId });
    }
    for (const v of Object.values(remaining.viewers)) {
      if (v.keptVersion === undefined) continue;
      sources.set(v.key, { key: v.key, name: v.name, keptVersion: v.keptVersion, ...oldKeyId });
    }
    const gone = [removedKey, oldDrive.key, target.key].filter(
      (key): key is string => key !== undefined,
    );
    for (const goneKey of gone) sources.delete(goneKey);
    const earlier = [...sources.values()].slice(0, MAX_EARLIER);

    const keys = new Set(earlier.map((e) => e.key));
    const removed = Object.fromEntries(
      Object.entries(removedAll).filter(([id]) => keys.has(id.split(":")[0])),
    );
    const earlierFile: EarlierFile = { version: 1, earlier };
    await target.put("/device.json", await device(target.key));
    await target.put(
      "/folder.json",
      Buffer.from(
        JSON.stringify({
          version: 1,
          name: record.name,
          ...(newKey ? { keyId: newKey.id } : {}),
          ...(keyring ? { keyring } : {}),
        }),
      ),
    );
    await target.put("/removed.json", Buffer.from(JSON.stringify({ version: 1, removed })));
    await target.put("/viewers.json", Buffer.from(JSON.stringify({ version: 1, viewers: {} })));
    // The Admin is never listed in their own registry.
    await target.put("/members.json", Buffer.from(JSON.stringify({ version: 1, members: {} })));
    await target.put("/earlier.json", Buffer.from(JSON.stringify(earlierFile)));
    failed = false;
    return [
      null,
      {
        shareKey: target.key,
        driveKey: target.key,
        invite: { code: inviteCode },
        earlier,
        moves,
        earlierAdmins: adminKeys,
      },
    ];
  } catch (thrown: unknown) {
    return [{ kind: "rotate-failed", message: errText(thrown) }, null];
  } finally {
    try {
      if (fresh) await drives.release(fresh);
    } catch {
      // already closed
    }
    // Nobody was told of the new drives yet: a failed move's only take space.
    if (failed) for (const name of opened) await deleteTarget(name);
  }
}

/** What `reading` gives, or "timedOut" after {@link EARLIER_ADMIN_COPY_MS}. */
async function inCopyTime<T>(reading: Promise<T>): Promise<T | "timedOut"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<"timedOut">((resolve) => {
    timer = setTimeout(() => resolve("timedOut"), EARLIER_ADMIN_COPY_MS);
  });
  try {
    return await Promise.race([reading, timedOut]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Copies an earlier Admin's photos and thumbnails, except the album's removed ones, onto `to`.
 * The first file, or part of the list, that stops arriving makes the copy incomplete.
 */
export async function copyEarlierAdmin(
  from: Drive,
  to: Drive,
  removedIds: ReadonlySet<string>,
): Promise<AlbumResult<true>> {
  try {
    for (const dir of ["/photos", "/thumbs"]) {
      const listing = from.list(dir)[Symbol.asyncIterator]();
      for (;;) {
        const next = await inCopyTime(listing.next());
        if (next === "timedOut") return [{ kind: "copy-incomplete", message: dir }, null];
        if (next.done) break;
        const entry = next.value;
        if (removedIds.has(idOfPath(entry.path))) continue;
        const copy = await from.copyTo(entry.path, to, { timeoutMs: EARLIER_ADMIN_COPY_MS });
        if (copy !== "copied") return [{ kind: "copy-incomplete", message: entry.path }, null];
      }
    }
    return [null, true];
  } catch (thrown: unknown) {
    return [{ kind: "copy-incomplete", message: errText(thrown) }, null];
  }
}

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
 * thumbnails onto its new drive, leaving out the ones deleted before or while they
 * are copied: `deletedIds` is asked around each copy. Existing paths of the same
 * size are skipped, so a run cut short can be repeated. */
export async function copyOwnEntries(
  from: Drive,
  to: Drive,
  deletedIds: () => Promise<ReadonlySet<string>>,
): Promise<number> {
  let copied = 0;
  for (const dir of ["/photos", "/thumbs"]) {
    const have = new Map<string, number>();
    for await (const entry of to.list(dir)) have.set(entry.path, entry.size);
    for await (const entry of from.list(dir)) {
      if (have.get(entry.path) === entry.size) continue;
      const id = idOfPath(entry.path);
      if ((await deletedIds()).has(id)) continue;
      // A photo deleted meanwhile does not end the copy of the others.
      const copy = await copyListed(entry, { from, to }).catch(async (thrown: unknown) => {
        if ((await deletedIds()).has(id)) return "deleted" as const;
        throw thrown;
      });
      if (copy === "deleted") continue;
      if ((await deletedIds()).has(id)) {
        await to.clear(entry.path);
        await to.del(entry.path);
        continue;
      }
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

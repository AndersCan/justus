/**
 * What an album's own drives hold, and the drive work of creating, naming,
 * listing, moving to a new key and removing a member, over the drive port. photo-store keeps the
 * saved records, swarm topics, invites and notifications.
 */
import type { Drive, DriveStore } from "../ports/drive-store";
import type {
  AdminChange,
  EndedInviteLink,
  FolderNotice,
  FolderSummary,
  InvitedFriend,
  InviteLinkSummary,
  Role,
} from "@justus/core";
import {
  parseFolderName,
  parseRegistry,
  parseRemoved,
  type LinkTime,
  type Removal,
  type RegistryFile,
} from "../membership/records";
import { copyAlbumEntries } from "../rotate-album";
import { liveOwed, type OwedOffers } from "../membership/offers";
import { errText, type P2pLog } from "../p2p-log.ts";
import { MAX_REMOVED_BYTES, readRecord } from "../membership/join.ts";

const DRIVE_PATH_DEVICE = "/device.json";
const DRIVE_PATH_FOLDER = "/folder.json";
const DRIVE_PATH_MEMBERS = "/members.json";
const DRIVE_PATH_REMOVED = "/removed.json";

export type AlbumLog = P2pLog;

export type AlbumError =
  | { kind: "write-failed"; message: string }
  | { kind: "no-such-member"; message: string }
  | { kind: "rotate-failed"; message: string }
  | { kind: "clear-failed"; message: string }
  | { kind: "copy-incomplete"; message: string }
  /** The phone lacks the room for a second copy of the album's photos. */
  | { kind: "no-space"; message: string; neededBytes: number; freeBytes: number }
  | { kind: "photo-missing"; message: string };
/** The repo's error tuple (ADR 0002 decision 8). */
export type AlbumResult<T> = [AlbumError, null] | [null, T];

/** Options for `createAlbumDrive`: the album's id, name, key and the device-writing callback. */
export interface CreateAlbumDriveOptions {
  id: string;
  name: string;
  /** Missing for an album of smaller copies. */
  kind?: "originals";
  albumKey: { id: string; key: string };
  device: (driveKey: string) => Promise<Uint8Array>;
}

/** Opens the new album's own drive (namespace `folder/<id>`, never the identity
 * drive) with the album key, and writes who made it, its name and the key's id. */
export async function createAlbumDrive(
  drives: DriveStore,
  options: CreateAlbumDriveOptions,
): Promise<AlbumResult<Drive>> {
  const { id, name, kind, albumKey, device } = options;
  try {
    // Without a namespace, `openOwn()` is the device's own identity drive.
    const drive = await drives.openOwn(`folder/${id}`, {
      albumKey: Buffer.from(albumKey.key, "hex"),
    });
    await drive.put(DRIVE_PATH_DEVICE, await device(drive.key));
    await drive.put(
      DRIVE_PATH_FOLDER,
      Buffer.from(
        JSON.stringify({ version: 1, name, keyId: albumKey.id, ...(kind ? { kind } : {}) }),
      ),
    );
    return [null, drive];
  } catch (thrown: unknown) {
    return [{ kind: "write-failed", message: errText(thrown) }, null];
  }
}

/** The name the Admin's `/folder.json` gives an album this device joined, when
 * it differs from the one shown. An Admin's own album never takes a name from a drive. */
export async function albumNameUpdate(
  folderDrive: Drive,
  options: { role: Role; current: string; log: AlbumLog },
): Promise<string | undefined> {
  const { role, current, log } = options;
  if (role === "creator") return undefined;
  const name = parseFolderName(await readRecord(folderDrive, { path: DRIVE_PATH_FOLDER, log }));
  if (name === "" || name === current) return undefined;
  return name;
}

export type AlbumSummarySource = {
  record: {
    id: string;
    name: string;
    role: Role;
    pending?: boolean;
    ofPerson?: string;
    shareKey: string;
    createdAt: number;
    invite?: { code: string; owner?: string; links?: readonly LinkTime[] };
    /** Codes that were taken back, the last one at the end. */
    retiredInvites?: readonly string[];
    retiredWhy?: Readonly<Record<string, "turnedOff" | "replaced">>;
    /** One for each code an earlier Admin handed over, the one in use then too. */
    handoverChains?: Readonly<Record<string, unknown>>;
    offerOwed?: OwedOffers;
    invited?: string[];
    invitedRoles?: Record<string, "reader" | "member">;
    declinedFriends?: string[];
    removals?: Readonly<Record<string, Removal>>;
    unknownRemovals?: Readonly<Record<string, Removal>>;
    earlier?: Array<{ key: string; name: string }>;
    adminChain?: string[];
    moving?: Record<string, { key: string }>;
    movingUnknown?: Record<string, { key: string }>;
    notice?: FolderNotice;
    whoLeft?: string[];
    askedToAdd?: number;
    askPutAway?: number;
    whoJoined?: { name: string }[];
    handover?: { to: { name: string; key: string }; written?: boolean };
  };
  selfDrive: { key: string };
  /** Who handed the album to whom since this app started. */
  adminChanged?: AdminChange;
  memberDrives: ReadonlyMap<string, unknown>;
  /** People the Admin accepted as Viewers, by key. */
  viewers: Readonly<Record<string, unknown>>;
};

/** The links that still work (not ended, not run out), newest first. */
function liveLinks(record: AlbumSummarySource["record"], now: number): InviteLinkSummary[] {
  const removals = [record.removals, record.unknownRemovals].flatMap((kept) =>
    Object.values(kept ?? {}),
  );
  const lastRemoveAt = Math.max(0, ...removals.map((removal) => removal.at));
  return (record.invite?.links ?? [])
    .filter((l) => l.ended === undefined && l.to > now)
    .sort((a, b) => b.from - a.from)
    .map((l) => ({
      madeAt: l.from,
      endsAt: l.to,
      ...(l.by !== undefined ? { madeBy: l.by } : {}),
      ...(l.from <= lastRemoveAt ? { beforeRemove: true } : {}),
    }));
}

interface LastEndedOptions {
  now: number;
}

/** When the link stopped working: turned off, else run out. */
function stoppedAt(link: LinkTime): number {
  return link.ended ?? link.to;
}

/** The link this phone made that stopped working last. One made by an earlier Admin does not count: this person did not send it. */
function lastEndedLink(
  record: AlbumSummarySource["record"],
  options: LastEndedOptions,
): EndedInviteLink | undefined {
  const { now } = options;
  const ended = (record.invite?.links ?? [])
    .filter((link) => link.by === undefined && stoppedAt(link) <= now)
    .sort((a, b) => stoppedAt(b) - stoppedAt(a));
  const [last] = ended;
  if (last) return { why: last.ended === undefined ? "ranOut" : "turnedOff", endsAt: last.to };
  // Turning off all links gives the album a new code, which has no links yet.
  const retired = record.retiredInvites?.at(-1);
  // With the code that was handed over still in use, whoever had the album before turned them off.
  const isByEarlierAdmin = record.handoverChains?.[record.invite?.code ?? ""] !== undefined;
  if (isByEarlierAdmin) return undefined;
  const isAllOff = retired !== undefined && record.retiredWhy?.[retired] === "turnedOff";
  return isAllOff ? { why: "turnedOff" } : undefined;
}

/** What only the Admin's phone gets about the album's links. */
function adminLinks(record: AlbumSummarySource["record"], options: LastEndedOptions) {
  const { now } = options;
  const lastEnded = lastEndedLink(record, options);
  return { links: liveLinks(record, now), ...(lastEnded ? { lastEnded } : {}) };
}

type AlbumSummaryOptions = {
  ownIdentity: string;
  /** Of these drives, one for each person: somebody who lost a phone has a drive for each of theirs. */
  onePerPerson?: (keys: readonly string[]) => string[];
  /** The identity key this phone has read for a drive key, if any. */
  identityOf?: (key: string) => string | undefined;
};

/** What the album list shows for one album. `ownIdentity` names the Admin of
 * an album whose invite has no owner (this device's own). */
export function albumSummary(
  album: AlbumSummarySource,
  options: AlbumSummaryOptions,
): FolderSummary {
  const { record, selfDrive, memberDrives, viewers } = album;
  const role = record.role;
  // A pending reader reports the drive it asked to be enrolled with.
  const driveKey = role !== "reader" || record.pending ? selfDrive.key : "";
  /** Everyone who sees the album: the Admin, this device, the live Collaborators,
   * the Viewers and, on the Admin's phone, people still moving, each counted once. */
  const earlier = new Set((record.earlier ?? []).map((e) => e.key));
  const people = new Set([
    // After a handover the share key is still the first Admin's drive.
    record.adminChain?.at(-1) ?? record.shareKey,
    // Somebody's own computer is on no list and counts as nobody.
    ...(record.ofPerson ? [] : [selfDrive.key]),
    ...Object.keys(viewers),
    ...Object.values(record.moving ?? {}).map((m) => m.key),
    ...Object.values(record.movingUnknown ?? {}).map((m) => m.key),
  ]);
  for (const key of memberDrives.keys()) if (!earlier.has(key)) people.add(key);
  const shown = options.onePerPerson?.([...people]) ?? [...people];
  const memberCount = shown.length;
  const identities = shown.flatMap((key) => {
    const identity = key === selfDrive.key ? undefined : options.identityOf?.(key);
    return identity === undefined || identity === options.ownIdentity ? [] : [{ key, identity }];
  });
  const isViewer =
    !record.pending &&
    !record.notice &&
    (role === "reader" || (role === "member" && viewers[selfDrive.key] !== undefined));
  const waitingFor =
    role === "creator"
      ? Object.entries(liveOwed(record.offerOwed, Date.now()))
          .sort((a, b) => a[1] - b[1])
          .map(([identity]) => identity)
      : [];
  const owed = new Set(waitingFor);
  const invitedFriends: InvitedFriend[] =
    role === "creator"
      ? [...waitingFor, ...(record.invited ?? []).filter((identity) => !owed.has(identity))].map(
          (identity) => ({ identity, role: record.invitedRoles?.[identity] ?? "member" }),
        )
      : [];
  return {
    id: record.id,
    name: record.name,
    role,
    pending: Boolean(record.pending),
    shareKey: record.shareKey,
    driveKey,
    members: memberCount,
    addedAt: record.createdAt,
    ...(record.notice ? { notice: record.notice } : {}),
    ...(isViewer && record.askedToAdd !== undefined ? { askedToAdd: record.askedToAdd } : {}),
    ...(isViewer && record.askedToAdd !== undefined && record.askPutAway === record.askedToAdd
      ? { askPutAway: true }
      : {}),
    ...(role === "creator" && record.whoLeft?.length ? { whoLeft: record.whoLeft } : {}),
    ...(role !== "creator" && !record.notice && record.whoJoined?.length
      ? { whoJoined: record.whoJoined.map((j) => j.name) }
      : {}),
    ...(role !== "creator" && !record.notice && album.adminChanged
      ? { adminChanged: album.adminChanged }
      : {}),
    ...(waitingFor.length > 0 ? { waitingFor } : {}),
    ...(role === "creator" && record.handover
      ? {
          handingOver: {
            key: record.handover.to.key,
            name: record.handover.to.name,
            final: record.handover.written === true,
          },
        }
      : {}),
    ...(invitedFriends.length > 0 ? { invitedFriends } : {}),
    ...(role === "creator" && record.declinedFriends
      ? { declinedFriends: [...record.declinedFriends] }
      : {}),
    ...(identities.length > 0 ? { identities } : {}),
    ...(record.invite
      ? {
          invite: {
            code: record.invite.code,
            owner: record.invite.owner ?? options.ownIdentity,
            ...(role === "creator" ? adminLinks(record, { now: Date.now() }) : {}),
          },
        }
      : {}),
  };
}

/** Admin only: takes `memberKey` out of the album's registry. The drive itself
 * refuses the write on any other device. */
export async function removeAlbumMember(
  folderDrive: Drive,
  options: { memberKey: string; log: AlbumLog },
): Promise<AlbumResult<RegistryFile>> {
  const { memberKey, log } = options;
  const registry = parseRegistry(await readRecord(folderDrive, { path: DRIVE_PATH_MEMBERS, log }));
  if (!registry.members[memberKey]) {
    return [{ kind: "no-such-member", message: "No such member" }, null];
  }
  delete registry.members[memberKey];
  try {
    await folderDrive.put(DRIVE_PATH_MEMBERS, Buffer.from(JSON.stringify(registry)));
  } catch (thrown: unknown) {
    return [{ kind: "write-failed", message: errText(thrown) }, null];
  }
  return [null, registry];
}

export type AlbumPorts = { drives: DriveStore; log: AlbumLog; openTimeoutMs: number };

/** What an album this device started takes on when it moves to a new key. */
export type RotatedAlbum = {
  shareKey: string;
  driveKey: string;
  invite: { code: string };
  earlier: Array<{ key: string; name: string }>;
  notice: { kind: "newKey" };
  rotatedAt: number;
};

/** Moves an album this device started to a new drive (saved state 1 to 2):
 * copies its own photos, keeps the old members' drives as read-only sources and
 * their tombstones, and names the album. Nothing is returned until every write
 * succeeded, so a failure leaves the record as it was. */
export async function rotateAlbum(
  ports: AlbumPorts,
  options: {
    record: { id: string; name: string; shareKey: string };
    /** The identity drive. An album from before #195 lives on it; it is never released. */
    ownDrive: Drive;
    device: (driveKey: string) => Promise<Uint8Array>;
    inviteCode: string;
    now: number;
  },
): Promise<AlbumResult<RotatedAlbum>> {
  const { drives, log, openTimeoutMs } = ports;
  const { record, ownDrive, device, inviteCode, now } = options;
  const legacy = record.shareKey === ownDrive.key;
  let old: Drive | null = null;
  let fresh: Drive | null = null;
  try {
    if (legacy) {
      old = ownDrive;
    } else {
      const [openErr, opened] = await drives.open(record.shareKey, { timeoutMs: openTimeoutMs });
      if (openErr) return [{ kind: "rotate-failed", message: openErr.message }, null];
      old = opened;
    }
    const target = await drives.openOwn(`album/${record.id}`);
    fresh = target;
    await copyAlbumEntries(old, target);
    const registry = parseRegistry(await readRecord(old, { path: DRIVE_PATH_MEMBERS, log }));
    const earlier = Object.values(registry.members)
      .filter((m) => m.key !== target.key)
      .map((m) => ({ key: m.key, name: m.name }));
    const keys = new Set(earlier.map((e) => e.key));
    const removed = Object.fromEntries(
      Object.entries(
        parseRemoved(
          await readRecord(old, { path: DRIVE_PATH_REMOVED, log, maxBytes: MAX_REMOVED_BYTES }),
        ),
      ).filter(([id]) => keys.has(id.split(":")[0])),
    );
    await target.put(DRIVE_PATH_DEVICE, await device(target.key));
    await target.put(
      DRIVE_PATH_FOLDER,
      Buffer.from(JSON.stringify({ version: 1, name: record.name })),
    );
    await target.put(DRIVE_PATH_REMOVED, Buffer.from(JSON.stringify({ version: 1, removed })));
    return [
      null,
      {
        shareKey: target.key,
        driveKey: target.key,
        invite: { code: inviteCode },
        earlier,
        notice: { kind: "newKey" },
        rotatedAt: now,
      },
    ];
  } catch (thrown: unknown) {
    return [{ kind: "rotate-failed", message: errText(thrown) }, null];
  } finally {
    try {
      if (old && !legacy) await drives.release(old);
    } catch {
      // already closed
    }
    try {
      if (fresh) await drives.release(fresh);
    } catch {
      // already closed
    }
  }
}

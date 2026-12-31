/**
 * The join flow (join, request, accept) over the drive and network ports.
 * photo-store keeps the session state and calls these in order.
 */
import type { DeclinedAsk, InviteLinkSummary, JoinRequest } from "@justus/core";
import type { Drive, DriveStore, OpenResult } from "../ports/drive-store";
import type { PeerNetwork } from "../ports/peer-network";
import {
  isHexKey,
  CLOCK_SLACK_MS,
  DECLINE_SHOWN_MS,
  askLinkState,
  isTextJSON,
  parseFolderName,
  parseJoinRequests,
  parseRegistry,
  parseRequestsFile,
  parseSealedAsk,
  parseViewers,
  validLinkEnd,
  type LinkTime,
  type RegistryFile,
  type Decline,
  type Removal,
  type RequestsFile,
  type ViewersFile,
} from "./records";
import { errText, short, type P2pLog } from "../p2p-log.ts";

export const DRIVE_PATH_MEMBERS = "/members.json";
export const DRIVE_PATH_VIEWERS = "/viewers.json";
export const DRIVE_PATH_FOLDER = "/folder.json";
export const DRIVE_PATH_REQUESTS = "/requests.json";
/** Cap on a small JSON record read off a drive. Any member, or any peer on an album
 * topic for `/requests.json`, controls these bytes; without a cap one file can
 * exhaust memory. 1 MiB holds thousands of members. */
export const MAX_PEER_JSON_BYTES = 1024 * 1024;
/** For the list of deleted photos, which only grows: about 80,000 of them. Only the Admin writes it. */
export const MAX_REMOVED_BYTES = 16 * 1024 * 1024;

/** A peer record that is not on this device and cannot be fetched (the peer left) reads as missing after this long; the next poll retries. */
const PEER_READ_TIMEOUT_MS = 5_000;

export type JoinLog = P2pLog;

export type JoinPorts = {
  drives: DriveStore;
  network: PeerNetwork;
  log: JoinLog;
  /** Max ms to wait for a remote drive to be ready. */
  openTimeoutMs: number;
};

export type JoinError =
  | { kind: "cannot-open"; message: string }
  | { kind: "already-enrolled"; message: string }
  | { kind: "write-failed"; message: string };

/** The repo's error tuple (ADR 0002 decision 8, same shape as OpenResult). */
export type JoinResult<T> = [JoinError, null] | [null, T];

export type FoundJoinRequest = {
  request: JoinRequest;
  /** Identity drive whose outbox listed it. */
  identity: string;
  /** Made through the folder's invite code. */
  viaInvite: boolean;
  /** Asked through a code held at a Remove: link times of the current code do not apply. */
  held?: true;
  /** The end time of the link the asker opened, from the sealed ask. Their claim, unchecked. */
  linkEnd?: number;
};

export type FoundJoinRequests = {
  requests: FoundJoinRequest[];
  /** Requester keys dropped: listed by more than one outbox (anyone can write any key into their own outbox),
   * or named by an identity other than the one the album knows the key under. */
  ambiguous: string[];
  /** For each outbox read, the requester keys it lists. An outbox that did not open or was not read is absent. */
  listedKeys: Map<string, Set<string>>;
};

/** Reads a small text record, or null when missing, unreadable, or larger
 * than `maxBytes` ({@link MAX_PEER_JSON_BYTES} when it is not given). */
export async function readRecord(
  drive: Drive,
  options: { path: string; log: JoinLog; timeoutMs?: number; maxBytes?: number },
): Promise<string | null> {
  const { path, log, timeoutMs, maxBytes = MAX_PEER_JSON_BYTES } = options;
  try {
    const text = await drive.readSmall(
      path,
      maxBytes,
      timeoutMs === undefined ? undefined : { timeoutMs },
    );
    return text ?? null;
  } catch (thrown: unknown) {
    log("error", { where: "drive.read", drive: short(drive.key), path, err: errText(thrown) });
    return null;
  }
}

export interface ReadRegistryOptions {
  log: JoinLog;
  /** Longest the read may take; without it the read waits as long as the drive takes. */
  timeoutMs?: number;
}

export async function readRegistry(
  drive: Drive,
  options: ReadRegistryOptions,
): Promise<RegistryFile> {
  return parseRegistry(
    await readRecord(drive, {
      path: DRIVE_PATH_MEMBERS,
      log: options.log,
      timeoutMs: options.timeoutMs,
    }),
  );
}

export async function readViewers(
  drive: Drive,
  options: { log: JoinLog; timeoutMs?: number },
): Promise<ViewersFile> {
  return parseViewers(
    await readRecord(drive, {
      path: DRIVE_PATH_VIEWERS,
      log: options.log,
      timeoutMs: options.timeoutMs,
    }),
  );
}

/** The drive {@link openWithTopic} opens. `albumKey` is the album key the drive is opened with, when it has one. */
export interface OpenWithTopicTarget {
  key: string;
  server: boolean;
  albumKey?: Uint8Array;
}

/** Opens a drive by key, joining its swarm topic first so peers serve its
 * blocks (a remote `drive.ready()` otherwise waits forever). */
export async function openWithTopic(
  ports: JoinPorts,
  options: OpenWithTopicTarget,
): Promise<OpenResult<Drive>> {
  const { drives, network, log, openTimeoutMs } = ports;
  const { key, server, albumKey } = options;
  const topic = drives.discoveryKeyOf(key);
  const startedAt = Date.now();
  log("drive.open.start", { drive: short(key), topic: short(topic) });
  network.join(topic, { server });
  const [openErr, drive] = await drives.open(key, { timeoutMs: openTimeoutMs, albumKey });
  if (openErr) {
    log("drive.open.timeout", {
      drive: short(key),
      ms: Date.now() - startedAt,
      err: errText(openErr),
      conns: network.connectionCount(),
    });
    return [openErr, null];
  }
  log("drive.open.ready", {
    drive: short(key),
    ms: Date.now() - startedAt,
    peers: drive.stats().peers,
  });
  network.findPeers(topic, () => drive.stats().peers > 0, {
    drive: drive.key,
    peers: () => drive.stats().peers,
  });
  return [null, drive];
}

/** What {@link openAlbum} opens: the album's share key and, for an encrypted album, its album key. */
export interface OpenAlbumOptions {
  shareKey: string;
  albumKey?: Uint8Array;
}

/** Opens the album to join: its share drive, the registry and the folder name. */
export async function openAlbum(
  ports: JoinPorts,
  options: OpenAlbumOptions,
): Promise<JoinResult<{ folderDrive: Drive; registry: RegistryFile; folderName: string }>> {
  const [openErr, folderDrive] = await openWithTopic(ports, {
    key: options.shareKey,
    server: false,
    albumKey: options.albumKey,
  });
  if (openErr) return [{ kind: "cannot-open", message: errText(openErr) }, null];
  const registry = await readRegistry(folderDrive, { log: ports.log });
  const folderName = parseFolderName(
    await readRecord(folderDrive, { path: DRIVE_PATH_FOLDER, log: ports.log }),
  );
  return [null, { folderDrive, registry, folderName }];
}

/** Files (or re-files) this device's request to join an album on its identity
 * drive's outbox, then serves the album topic so the Admin can reach it. */
export async function writeJoinRequest(
  ports: JoinPorts,
  options: {
    identityDrive: Drive;
    folderDrive: Drive;
    shareKey: string;
    requesterKey: string;
    requesterName: string;
    folderName: string;
  },
): Promise<JoinResult<undefined>> {
  const { identityDrive, folderDrive, shareKey, requesterKey, requesterName, folderName } = options;
  const existingText = await readRecord(identityDrive, {
    path: DRIVE_PATH_REQUESTS,
    log: ports.log,
  });
  const file: RequestsFile = (existingText && parseRequestsFile(existingText)) || {
    version: 1,
    requests: {},
  };
  file.requests[shareKey] = {
    requesterKey,
    requesterName,
    shareKey,
    folderName,
    requestedAt: Date.now(),
  };
  try {
    await identityDrive.put(DRIVE_PATH_REQUESTS, Buffer.from(JSON.stringify(file)));
  } catch (thrown: unknown) {
    return [{ kind: "write-failed", message: errText(thrown) }, null];
  }
  try {
    ports.network.join(folderDrive.discoveryKey, { server: true });
    ports.network.findPeers(folderDrive.discoveryKey, () => folderDrive.stats().peers > 0, {
      drive: folderDrive.key,
      peers: () => folderDrive.stats().peers,
    });
  } catch (thrown: unknown) {
    console.error(`[justus] failed to announce drive on folder topic: ${errText(thrown)}`);
  }
  return [null, undefined];
}

/** Requester keys in an outbox that asked through `code`, each with the link end its seal carried. */
function inviteRequesters(text: string, code: string | undefined): Map<string, number | undefined> {
  const out = new Map<string, number | undefined>();
  const file = code ? parseRequestsFile(text) : undefined;
  for (const raw of Object.values(file?.requests ?? {}) as unknown[]) {
    if (!isTextJSON(raw) || raw.invite !== code) continue;
    if (typeof raw.requesterKey === "string" && isHexKey(raw.requesterKey)) {
      out.set(raw.requesterKey.toLowerCase(), validLinkEnd(raw.linkEnd));
    }
  }
  return out;
}

/** The outbox text with each invite entry for `code` given the `requesterKey`
 * its `sealedKey` opens to. An entry with no seal, a seal that cannot be opened,
 * or one that names another identity or code than the entry's, is dropped and
 * logged. */
async function openSealedEntries(
  text: string,
  options: {
    code: string | undefined;
    identity: string;
    openSealed: (sealed: string) => Promise<OpenResult<Uint8Array>>;
    log: JoinLog;
  },
): Promise<string> {
  const { code, identity, openSealed, log } = options;
  const file = code ? parseRequestsFile(text) : undefined;
  if (!file) return text;
  const requests: Record<string, unknown> = {};
  for (const [id, raw] of Object.entries(file.requests) as Array<[string, unknown]>) {
    if (!isTextJSON(raw) || raw.invite !== code) {
      requests[id] = raw;
      continue;
    }
    const drop = (reason: string) =>
      log("requests.sealed.dropped", { identity: short(identity), reason });
    if (raw.sealedKey === undefined) {
      drop("plain");
      continue;
    }
    if (typeof raw.sealedKey !== "string" || !/^[0-9a-f]+$/i.test(raw.sealedKey)) {
      drop("not-ours");
      continue;
    }
    const [openErr, bytes] = await openSealed(raw.sealedKey);
    const sealed = openErr ? undefined : parseSealedAsk(bytes);
    if (!sealed) {
      drop("not-ours");
    } else if (sealed.identity !== identity.toLowerCase()) {
      drop("identity");
    } else if (sealed.invite !== code) {
      drop("invite");
    } else {
      // linkEnd comes from the seal only: a plain one on the entry is replaced.
      requests[id] = { ...raw, requesterKey: sealed.key, linkEnd: sealed.linkEnd };
    }
  }
  return JSON.stringify({ version: 1, requests });
}

interface ReadOutboxOptions {
  identity: string;
  log: JoinLog;
}

/** The outbox on `identity`'s own drive; null when it cannot be opened or read now. */
export async function readOutbox(
  openOutbox: (identityKey: string) => Promise<OpenResult<Drive>>,
  options: ReadOutboxOptions,
): Promise<string | null> {
  const { identity, log } = options;
  const [openErr, drive] = await openOutbox(identity);
  if (openErr) {
    console.error(
      `[justus] cannot open requester drive ${identity.slice(0, 12)}: ${errText(openErr)}`,
    );
    return null;
  }
  return readRecord(drive, { path: DRIVE_PATH_REQUESTS, log, timeoutMs: PEER_READ_TIMEOUT_MS });
}

interface Outbox {
  text: string;
  /** The version of the drive it was read from, or an earlier one. */
  version: number;
}

/** The outbox in the newest version of `identity`'s drive this phone knows of; undefined when that is not all here. {@link readOutbox} then gives an older one. */
export async function readNewestOutbox(
  openOutbox: (identityKey: string) => Promise<OpenResult<Drive>>,
  options: ReadOutboxOptions,
): Promise<Outbox | undefined> {
  const { identity, log } = options;
  const [openErr, drive] = await openOutbox(identity);
  if (openErr) return undefined;
  try {
    // Before the read, which can only be of this version or a later one.
    const version = drive.version();
    const text = await drive.readSmall(DRIVE_PATH_REQUESTS, MAX_PEER_JSON_BYTES, {
      timeoutMs: PEER_READ_TIMEOUT_MS,
      older: false,
    });
    return text === undefined ? undefined : { text, version };
  } catch (thrown: unknown) {
    log("error", { where: "outbox.newest", drive: short(identity), err: errText(thrown) });
    return undefined;
  }
}

/** Reads the album's join requests off every identity's outbox, concurrently
 * so unreachable peers cost one timeout in total. `outboxOf` gives the text of
 * one, or null when it cannot be had now. A requester key listed by
 * more than one outbox is returned in `ambiguous` and in no request. So is a
 * key the album knows under a different identity (`known`); a key known with
 * no identity is kept. */
export async function readJoinRequests(
  outboxOf: (identity: string) => Promise<string | null>,
  options: {
    identities: Iterable<string>;
    folder: { id: string; name: string; shareKey: string; inviteCode?: string };
    openSealed: (sealed: string) => Promise<OpenResult<Uint8Array>>;
    log: JoinLog;
    /** Requester key -> the identity the album knows it under, or undefined when that identity is unknown. */
    known?: ReadonlyMap<string, string | undefined>;
  },
): Promise<FoundJoinRequests> {
  const { folder, log } = options;
  const tasks = [...options.identities].map(async (identity) => {
    const empty = {
      identity,
      found: [] as JoinRequest[],
      invited: new Map<string, number | undefined>(),
      read: false,
    };
    const outbox = await outboxOf(identity);
    if (outbox === null) return empty;
    const text = await openSealedEntries(outbox, {
      code: folder.inviteCode,
      identity,
      openSealed: options.openSealed,
      log,
    });
    const found = parseJoinRequests(text, {
      shareKey: folder.shareKey,
      folderId: folder.id,
      folderName: folder.name,
      inviteCode: folder.inviteCode,
    });
    return { identity, found, invited: inviteRequesters(text, folder.inviteCode), read: true };
  });
  const settled = await Promise.allSettled(tasks);
  const listed = settled.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
  const owners = new Map<string, Set<string>>();
  for (const l of listed) {
    for (const req of l.found) {
      const set = owners.get(req.requesterKey) ?? new Set<string>();
      set.add(l.identity);
      owners.set(req.requesterKey, set);
    }
  }
  const requests: FoundJoinRequest[] = [];
  const ambiguous: string[] = [];
  const listedKeys = new Map<string, Set<string>>();
  for (const l of listed) {
    if (l.read) listedKeys.set(l.identity, new Set(l.found.map((req) => req.requesterKey)));
  }
  for (const l of listed) {
    for (const req of l.found) {
      const knownAs = options.known?.get(req.requesterKey);
      const foreign = knownAs !== undefined && knownAs !== l.identity;
      if ((owners.get(req.requesterKey)?.size ?? 0) > 1 || foreign) {
        if (!ambiguous.includes(req.requesterKey)) ambiguous.push(req.requesterKey);
        continue;
      }
      const linkEnd = l.invited.get(req.requesterKey);
      requests.push({
        request: req,
        identity: l.identity,
        viaInvite: l.invited.has(req.requesterKey),
        ...(linkEnd !== undefined && { linkEnd }),
      });
    }
  }
  return { requests, ambiguous, listedKeys };
}

/** Requester key -> the identities whose outbox listed it, across the reads this session made. */
export type AskMemory = Map<string, Set<string>>;

/** Records what each read outbox lists, and forgets an identity whose read
 * outbox no longer lists the key. An outbox that was not read keeps its keys. */
export function noteListedAsks(
  memory: AskMemory,
  listedKeys: ReadonlyMap<string, ReadonlySet<string>>,
): void {
  for (const [key, identities] of memory) {
    for (const identity of [...identities]) {
      const listed = listedKeys.get(identity);
      if (listed && !listed.has(key)) identities.delete(identity);
    }
    if (identities.size === 0) memory.delete(key);
  }
  for (const [identity, keys] of listedKeys) {
    for (const key of keys) {
      const identities = memory.get(key) ?? new Set<string>();
      identities.add(identity);
      memory.set(key, identities);
    }
  }
}

/** The identity each remembered key was first shown under, for `known` in a read. */
export function rememberedIdentities(memory: AskMemory): Map<string, string | undefined> {
  return new Map([...memory].map(([key, identities]) => [key, [...identities][0]]));
}

/** Notes a read in the memory and drops every ask whose key is remembered under
 * two identities: neither is shown until one of them is no longer listed. */
export function applyAskMemory(found: FoundJoinRequests, memory: AskMemory): FoundJoinRequests {
  noteListedAsks(memory, found.listedKeys);
  const contested = [...memory].filter(([, identities]) => identities.size > 1).map(([key]) => key);
  if (contested.length === 0) return found;
  return {
    ...found,
    requests: found.requests.filter((f) => !contested.includes(f.request.requesterKey)),
    ambiguous: [...new Set([...found.ambiguous, ...contested])],
  };
}

function answerClosesRequest(
  f: FoundJoinRequest,
  options: {
    answers: Record<string, "accepted" | "declined"> | undefined;
    declinedAsks?: Readonly<Record<string, number>>;
  },
): boolean {
  const answer = options.answers?.[f.identity];
  if (!answer) return false;
  if (answer === "accepted") return true;
  const answeredAsk = options.declinedAsks?.[f.identity];
  return answeredAsk === undefined || f.request.requestedAt <= answeredAsk;
}

/** The album's link a request came through: the window ending exactly
 * when the asker's link did, and open at the time of the ask. Never reads the
 * current time, so a link that ended while the request waits still names it. */
function linkOf(
  f: FoundJoinRequest,
  linkTimes: readonly LinkTime[] | undefined,
): InviteLinkSummary | undefined {
  const at = f.request.requestedAt;
  const w = (linkTimes ?? []).find(
    (win) =>
      win.to === f.linkEnd && win.from - CLOCK_SLACK_MS <= at && at <= win.to + CLOCK_SLACK_MS,
  );
  if (!w) return undefined;
  return { madeAt: w.from, endsAt: w.to, ...(w.by !== undefined ? { madeBy: w.by } : {}) };
}

/** Why the album's links turn this request away, or undefined when they let it through.
 * Friend invites and held asks are never turned away. */
export function linkTurnsAway(
  f: FoundJoinRequest,
  options: { invited?: ReadonlySet<string>; linkTimes?: readonly LinkTime[] },
): "ended" | "expired" | undefined {
  if (!f.viaInvite || f.held || options.invited?.has(f.identity)) return undefined;
  const state = askLinkState(options.linkTimes, { at: f.request.requestedAt, linkEnd: f.linkEnd });
  return state === "works" ? undefined : state;
}

/** Whether an ask is from somebody removed who did not ask again through a newer link: it names a link
 * from before the Remove or one this album does not have, or it names none and was filed before the Remove. An open
 * friend invite was sent after the Remove, which ends the earlier ones, so it lets them ask. The Admin is told nothing about a refused one. */
export function isRefusedReturn(
  f: FoundJoinRequest,
  options: {
    removals?: Readonly<Record<string, Removal>>;
    invited?: ReadonlySet<string>;
    linkTimes?: readonly LinkTime[];
  },
): boolean {
  const removal = options.removals?.[f.identity];
  if (!removal || options.invited?.has(f.identity)) return false;
  if (!f.viaInvite || f.held) return true;
  const links = options.linkTimes ?? [];
  if (f.linkEnd !== undefined) {
    // Both times are the Admin's own. The time of the ask comes from the asker's clock, which may be behind.
    const link = links.find((each) => each.to === f.linkEnd);
    return link === undefined || link.from <= removal.at;
  }
  const { requestedAt } = f.request;
  if (requestedAt <= removal.at) return true;
  // An older app names no link: some link from after the Remove must have worked when it asked. An album without link times has only the time of the ask.
  const newer = links.filter((link) => link.from > removal.at);
  if (links.length === 0) return false;
  return newer.length === 0 || askLinkState(newer, { at: requestedAt }) !== "works";
}

interface DeclinesShownOptions {
  folderId: string;
  now: number;
  /** Identities whose new request is listed. */
  listed: ReadonlySet<string>;
}

/** The declines an Admin's page shows for one album: younger than DECLINE_SHOWN_MS, none for a person whose new request is listed, newest first. */
export function declinesShown(
  declines: Readonly<Record<string, Decline>> | undefined,
  options: DeclinesShownOptions,
): DeclinedAsk[] {
  const shown: DeclinedAsk[] = [];
  for (const [identity, decline] of Object.entries(declines ?? {})) {
    if (options.now - decline.at >= DECLINE_SHOWN_MS || options.listed.has(identity)) continue;
    shown.push({
      folderId: options.folderId,
      requesterKey: decline.requesterKey,
      requesterName: decline.name,
      declinedAt: decline.at,
      ...(decline.linkEnd !== undefined && { linkEnd: decline.linkEnd }),
    });
  }
  return shown.sort((a, b) => b.declinedAt - a.declinedAt);
}

/** The requests still waiting on the Admin: not enrolled, not denied, and not
 * an invite request that already has an answer. */
export function pendingJoinRequests(
  found: FoundJoinRequest[],
  options: {
    registry: RegistryFile;
    denied: ReadonlySet<string>;
    /** Plain requests said No to, by requester key, with the time of the request said No to; the same request is not listed, a different time is (the phone's clock can go back). */
    deniedAsks?: Readonly<Record<string, number>>;
    answers: Record<string, "accepted" | "declined"> | undefined;
    /** When the ask each declined identity was answered on; a newer request is listed again. */
    declinedAsks?: Readonly<Record<string, number>>;
    /** Identities with an open friend invite to this album: the Admin's phone lets
     * them in itself (`acceptOfferedFriend`), so they are not listed. */
    invited?: ReadonlySet<string>;
    /** When the album's invite links worked; an invite ask sent outside them is not listed. */
    linkTimes?: readonly LinkTime[];
    /** Keys accepted as Viewers: no longer pending. */
    viewers?: ReadonlySet<string>;
    /** Works out the check code for an identity; when absent, requests carry none. */
    checkCodeOf?: (identity: string) => string;
    /** Who this album's Admins removed, by identity: a request from one is refused (`isRefusedReturn`) or marked `removedEarlier`. */
    removals?: Readonly<Record<string, Removal>>;
  },
): JoinRequest[] {
  const enrolled = new Set(Object.values(options.registry.members).map((m) => m.key));
  const removalOf = (f: FoundJoinRequest) => options.removals?.[f.identity];
  return found
    .filter((f) => {
      const key = f.request.requesterKey;
      if (options.invited?.has(f.identity)) return false;
      if (linkTurnsAway(f, options) !== undefined) return false;
      if (enrolled.has(key)) return false;
      if (options.viewers?.has(key)) return false;
      if (isRefusedReturn(f, options)) return false;
      // The Remove denied their key too; an ask through a newer link is listed all the same.
      if (options.denied.has(key) && removalOf(f) === undefined) return false;
      const deniedAt = options.deniedAsks?.[key];
      const sameAsk = deniedAt !== undefined && f.request.requestedAt === deniedAt;
      if (!f.viaInvite && sameAsk) return false;
      if (f.viaInvite && answerClosesRequest(f, options)) return false;
      return true;
    })
    .map((f) => {
      const withIdentity = { ...f.request, requesterIdentity: f.identity };
      const link = f.viaInvite && !f.held ? linkOf(f, options.linkTimes) : undefined;
      const viaInvite = f.viaInvite ? { ...withIdentity, viaInvite: true } : withIdentity;
      const base = link ? { ...viaInvite, link } : viaInvite;
      const removal = removalOf(f);
      const marked = removal ? { ...base, removedEarlier: removal } : base;
      const flagged =
        f.viaInvite && options.answers?.[f.identity] === "declined"
          ? { ...marked, declinedEarlier: true }
          : marked;
      return options.checkCodeOf
        ? { ...flagged, checkCode: options.checkCodeOf(f.identity) }
        : flagged;
    });
}

/** Add the requester to the registry. The name comes from the requester's own
 * request, else a neutral label. The input registry is not changed. */
export async function acceptJoinRequest(
  folderDrive: Drive,
  options: {
    registry: RegistryFile;
    requesterKey: string;
    requests: JoinRequest[];
    /** Their name when the request cannot be read any more. */
    savedName?: string;
    color: number;
    /** Keeps the time they were first let in, for another drive of the same person. */
    addedAt?: number;
    /** Keeps the name they joined with, for another drive of the same person. */
    joinedAs?: string;
    /** The Admin let them in with Sharing off. */
    isSharingOff?: boolean;
  },
): Promise<JoinResult<{ registry: RegistryFile; member: RegistryFile["members"][string] }>> {
  const {
    registry,
    requesterKey,
    requests,
    savedName = "New member",
    color,
    addedAt,
    joinedAs,
    isSharingOff = false,
  } = options;
  if (registry.members[requesterKey]) {
    return [{ kind: "already-enrolled", message: "Member already enrolled" }, null];
  }
  const asked = requests.find((r) => r.requesterKey === requesterKey);
  const name = joinedAs ?? asked?.requesterName ?? savedName;
  const next: RegistryFile = {
    ...registry,
    members: {
      ...registry.members,
      [requesterKey]: {
        key: requesterKey,
        name,
        addedAt: addedAt ?? Date.now(),
        color,
        ...(isSharingOff && { isSharingOff }),
      },
    },
  };
  try {
    await folderDrive.put(DRIVE_PATH_MEMBERS, Buffer.from(JSON.stringify(next)));
  } catch (e) {
    return [{ kind: "write-failed", message: errText(e) }, null];
  }
  return [null, { registry: next, member: next.members[requesterKey] }];
}

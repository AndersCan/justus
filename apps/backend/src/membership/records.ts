import type { FormatMessage } from "../originals/format-messages.ts";
import type { HoldAnswer, HoldAsk } from "../originals/hold-messages.ts";
import {
  cleanPeerText,
  type JoinRequest,
  type LinkOffWhy,
  type OfferOthers,
  type OfferPerson,
} from "@justus/core";
import type { IdentityProof, IdentitySignature } from "../ports/drive-store";
import type { NewPhoneText } from "../new-phone/new-phone-texts";
import { parseColor } from "./colors";

export type RegistryFile = {
  version: 1;
  members: Record<
    string,
    {
      key: string;
      name: string;
      addedAt: number;
      /** The person's colour seat, set by the Admin. */
      color?: number;
    }
  >;
};

/** People the Admin accepted as Viewers: they see every photo and add none.
 * Their own drive is never read, so nothing they write reaches the album. */
export type ViewersFile = {
  version: 1;
  viewers: Record<
    string,
    {
      key: string;
      name: string;
      addedAt: number;
      /** Set when a Collaborator became a Viewer: their drive is read up to this version. */
      keptVersion?: number;
      /** The person's colour seat, set by the Admin. */
      color?: number;
    }
  >;
};

/** An album key: `id` names the key (16 lowercase hex chars), `key` is the 32-byte key (64 lowercase hex chars). */
export type AlbumKey = { id: string; key: string };

/** At most this many album keys are kept on an album record. */
export const MAX_ALBUM_KEYS = 10;

/** One album key entry read as a key, or undefined when it cannot be read. */
function readAlbumKey(entry: unknown): AlbumKey | undefined {
  if (!isTextJSON(entry)) return undefined;
  if (typeof entry.id !== "string" || !/^[0-9a-f]{16}$/i.test(entry.id)) return undefined;
  if (typeof entry.key !== "string" || !/^[0-9a-f]{64}$/i.test(entry.key)) return undefined;
  return { id: entry.id.toLowerCase(), key: entry.key.toLowerCase() };
}

/** The album keys of a record, newest first. Non-arrays list none; entries with a bad id or key are dropped,
 * repeats (by id) keep the first, and at most {@link MAX_ALBUM_KEYS} are kept. */
export function parseAlbumKeys(raw: unknown): AlbumKey[] {
  if (!Array.isArray(raw)) return [];
  const out: AlbumKey[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    const key = readAlbumKey(entry);
    if (!key || seen.has(key.id)) continue;
    seen.add(key.id);
    out.push(key);
    if (out.length === MAX_ALBUM_KEYS) break;
  }
  return out;
}

/** True when a record's album keys were given but some entry, or all of them, cannot be read. Nothing given is not damaged. */
export function albumKeysDamaged(raw: unknown): boolean {
  if (raw === undefined || raw === null) return false;
  if (!Array.isArray(raw)) return true;
  return raw.some((entry) => readAlbumKey(entry) === undefined);
}

/** An old drive of the album that stays a read source after a move. `keyId` is the album key id its drive
 * was opened with; missing means the drive is unencrypted. */
export type EarlierEntry = { key: string; name: string; keptVersion?: number; keyId?: string };

/** `/earlier.json` on an album's drive: the drives the album moved away from. */
export type EarlierFile = { version: 1; earlier: EarlierEntry[] };

/** At most this many entries are read from `/earlier.json`. */
export const MAX_EARLIER_ENTRIES = 1000;

export type RemovedFile = {
  version: 1;
  removed: Record<string, { memberKey: string; removedAt: number }>;
};

/**
 * Join-request outbox on the REQUESTER's own single-writer drive, keyed by the
 * target folder's share key. `requests()` on the creator side reads this.
 */
export type RequestsFile = {
  version: 1;
  requests: Record<
    string,
    {
      /** Album-key requests only; an invite ask carries `sealedKey` instead. */
      requesterKey?: string;
      /** An invite ask's drive key, sealed to the Admin's phone. */
      sealedKey?: string;
      requesterName: string;
      /** Set by old-style requests, which name the album by its share key. */
      shareKey?: string;
      folderName?: string;
      /** Set by requests made through an invite code: the code, never a key. */
      invite?: string;
      requestedAt: number;
    }
  >;
};

/** Longest display name or album name taken from a peer's drive. */
export const MAX_PEER_NAME = 80;

/** An invite names at most this many of the people already in the album. */
export const MAX_OFFER_PEOPLE = 20;
const MAX_OFFER_COUNT = 10_000;

export function isHexKey(key: string): boolean {
  return /^[0-9a-f]{64}$/i.test(key);
}

export function isTextJSON(value: unknown): value is { [k: string]: unknown } {
  return typeof value === "object" && value !== null;
}

/** A name read off a peer's drive: trimmed and clipped, else `fallback`. */
export function peerName(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  return cleanPeerText(value, MAX_PEER_NAME) || fallback;
}

export function isEnrolled(registry: RegistryFile, key: string): boolean {
  return Object.values(registry.members).some((m) => m.key === key);
}

/**
 * The entries that name a drive, under its key in lower case: a list can come from anybody, and a drive must not
 * pass for another one by how its key is written. Keeps a valid `color` and drops an invalid one; the rest is as read.
 */
function readMembers(members: { [key: string]: unknown }): RegistryFile["members"] {
  const read: RegistryFile["members"] = {};
  for (const entry of Object.values(members)) {
    if (!isTextJSON(entry) || typeof entry.key !== "string" || !isHexKey(entry.key)) continue;
    const key = entry.key.toLowerCase();
    const { color, ...rest } = entry;
    const valid = parseColor(color);
    const member = { ...rest, key } as RegistryFile["members"][string];
    read[key] = valid === undefined ? member : { ...member, color: valid };
  }
  return read;
}

export function parseRegistry(text: string | null): RegistryFile {
  if (text === null) return { version: 1, members: {} };
  try {
    const parsed = JSON.parse(text) as { version?: unknown; members?: unknown };
    if (parsed.version === 1 && isTextJSON(parsed.members)) {
      return { version: 1, members: readMembers(parsed.members) };
    }
  } catch {
    // malformed
  }
  return { version: 1, members: {} };
}

/** The Viewers in a `/viewers.json`. Missing, malformed or wrong-version files
 * list no one; an entry whose key is not a hex key matching its record key, or
 * whose time is not a number, is dropped. */
export function parseViewers(text: string | null): ViewersFile {
  const empty: ViewersFile = { version: 1, viewers: {} };
  if (text === null) return empty;
  try {
    const parsed = JSON.parse(text) as { version?: unknown; viewers?: unknown };
    if (parsed.version !== 1 || !isTextJSON(parsed.viewers)) return empty;
    const viewers: ViewersFile["viewers"] = {};
    for (const [listedKey, raw] of Object.entries(parsed.viewers)) {
      if (!isTextJSON(raw) || !isHexKey(listedKey)) continue;
      if (raw.key !== listedKey) continue;
      const recordKey = listedKey.toLowerCase();
      if (typeof raw.addedAt !== "number" || !Number.isFinite(raw.addedAt)) continue;
      const keptVersion =
        typeof raw.keptVersion === "number" &&
        Number.isInteger(raw.keptVersion) &&
        raw.keptVersion >= 0
          ? raw.keptVersion
          : undefined;
      const color = parseColor(raw.color);
      viewers[recordKey] = {
        key: recordKey,
        name: peerName(raw.name, "New member"),
        addedAt: raw.addedAt,
        ...(keptVersion === undefined ? {} : { keptVersion }),
        ...(color === undefined ? {} : { color }),
      };
    }
    return { version: 1, viewers };
  } catch {
    return empty;
  }
}

/** The entries of an `/earlier.json`. Missing, malformed or unknown-version files
 * list none (an unknown version is reported through `onUnsupported`); entries
 * with a bad key are dropped, repeats keep the first, and at most
 * {@link MAX_EARLIER_ENTRIES} are read. */
export function parseEarlier(text: string | null, onUnsupported?: () => void): EarlierEntry[] {
  if (text === null) return [];
  try {
    const parsed = JSON.parse(text) as { version?: unknown; earlier?: unknown } | null;
    if (!isTextJSON(parsed)) return [];
    if (parsed.version !== 1) {
      onUnsupported?.();
      return [];
    }
    if (!Array.isArray(parsed.earlier)) return [];
    const out: EarlierEntry[] = [];
    const seen = new Set<string>();
    for (const raw of parsed.earlier.slice(0, MAX_EARLIER_ENTRIES) as unknown[]) {
      if (!isTextJSON(raw) || typeof raw.key !== "string" || !isHexKey(raw.key)) continue;
      const key = raw.key.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const keptVersion =
        typeof raw.keptVersion === "number" &&
        Number.isInteger(raw.keptVersion) &&
        raw.keptVersion >= 0
          ? raw.keptVersion
          : undefined;
      const keyId =
        typeof raw.keyId === "string" && /^[0-9a-f]{16}$/i.test(raw.keyId)
          ? raw.keyId.toLowerCase()
          : undefined;
      out.push({
        key,
        name: peerName(raw.name, "Unknown device"),
        ...(keptVersion === undefined ? {} : { keptVersion }),
        ...(keyId === undefined ? {} : { keyId }),
      });
    }
    return out;
  } catch {
    return [];
  }
}

export function parseRemoved(text: string | null): RemovedFile["removed"] {
  if (text === null) return {};
  try {
    const parsed = JSON.parse(text) as { version?: unknown; removed?: unknown };
    if (parsed.version === 1 && isTextJSON(parsed.removed)) {
      return parsed.removed as RemovedFile["removed"];
    }
  } catch {
    // malformed
  }
  return {};
}

/** The album name in a `/folder.json`, or "" when missing or malformed. */
export function parseFolderName(text: string | null): string {
  if (text === null) return "";
  try {
    const parsed = JSON.parse(text) as { version?: unknown; name?: unknown };
    if (parsed.version === 1) return peerName(parsed.name, "");
  } catch {
    // malformed
  }
  return "";
}

/** The keyring drive key in a version-1 `/folder.json`, lowercased, or undefined when missing or not 64 hex. */
export function parseFolderKeyring(text: string | undefined): string | undefined {
  if (text === undefined) return undefined;
  try {
    const parsed: unknown = JSON.parse(text);
    if (!isTextJSON(parsed)) return undefined;
    const version: unknown = parsed.version;
    const keyring: unknown = parsed.keyring;
    if (typeof keyring !== "string") return undefined;
    if (version !== 1 || !isHexKey(keyring)) return undefined;
    return keyring.toLowerCase();
  } catch {
    // malformed
  }
  return undefined;
}

/** The album key id a version-1 `/folder.json` names, lowercased, or undefined when missing or not 16 hex. */
export function parseFolderKeyId(text: string | undefined): string | undefined {
  if (text === undefined) return undefined;
  try {
    const parsed: unknown = JSON.parse(text);
    if (!isTextJSON(parsed)) return undefined;
    const version: unknown = parsed.version;
    const keyId: unknown = parsed.keyId;
    if (typeof keyId !== "string") return undefined;
    if (version !== 1 || !/^[0-9a-f]{16}$/i.test(keyId)) return undefined;
    return keyId.toLowerCase();
  } catch {
    // malformed
  }
  return undefined;
}

/** What a person is called whose `/device.json` gives no name. */
export const UNKNOWN_DEVICE = "Unknown device";

/** The display name in a `/device.json`, or "Unknown device". */
export function parseDeviceName(text: string | null): string {
  const fallback = UNKNOWN_DEVICE;
  if (!text) return fallback;
  try {
    const parsed = JSON.parse(text) as { name?: unknown };
    return peerName(parsed.name, fallback);
  } catch {
    return fallback;
  }
}

/** The swarm key in a `/device.json`, or undefined when missing, non-hex or malformed. */
export function parseDeviceSwarmKey(text: string): string | undefined {
  try {
    const parsed = JSON.parse(text) as { swarmKey?: unknown };
    if (typeof parsed.swarmKey === "string" && isHexKey(parsed.swarmKey)) return parsed.swarmKey;
  } catch {
    // not JSON
  }
  return undefined;
}

/** The field of an identity drive's `/device.json` that names its sealing key. */
export const DRIVE_FIELD_BOX = "boxKey";

/** The sealing key a `/device.json` publishes (64 hex, lowercased), or undefined. */
export function boxKeyOf(deviceText: string | null): string | undefined {
  if (deviceText === null) return undefined;
  try {
    const parsed = JSON.parse(deviceText) as { [DRIVE_FIELD_BOX]?: unknown };
    const key = parsed[DRIVE_FIELD_BOX];
    if (typeof key === "string" && isHexKey(key)) return key.toLowerCase();
  } catch {
    // not JSON
  }
  return undefined;
}

/** The field of an identity drive's `/device.json` that names its X-Wing key. */
export const DRIVE_FIELD_XWING = "xwingKey";

/** The X-Wing public key a `/device.json` publishes (2432 hex, lowercased), or undefined. */
export function xwingKeyOf(deviceText: string | undefined): string | undefined {
  if (deviceText === undefined) return undefined;
  try {
    // Reflect.get throws on a non-object, which the catch turns into undefined.
    const key: unknown = Reflect.get(JSON.parse(deviceText), DRIVE_FIELD_XWING);
    if (typeof key === "string" && /^[0-9a-f]{2432}$/i.test(key)) return key.toLowerCase();
  } catch {
    // not JSON
  }
  return undefined;
}

/** What an ask seals for the Admin: the ask drive's key, bound to who asks and through which code. */
export type SealedAsk = {
  v: 1;
  key: string;
  identity: string;
  invite: string;
  /** End time (ms) of the link the asker opened. Their claim, unchecked. */
  linkEnd?: number;
};

/** The end time of a link when it is a positive whole number, else undefined. */
export function validLinkEnd(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

/** The peer protocol a link names, as a whole number from 1 to 999; anything else says nothing. */
export function validLinkProtocol(value: unknown): number | undefined {
  const isProtocol = typeof value === "number" && Number.isInteger(value);
  return isProtocol && value >= 1 && value <= 999 ? value : undefined;
}

export function sealedAskBytes(ask: Omit<SealedAsk, "v">): Uint8Array {
  return Buffer.from(JSON.stringify({ v: 1, ...ask }));
}

/** The ask in opened bytes, or undefined unless version 1 with three 64-hex fields. */
export function parseSealedAsk(bytes: Uint8Array): SealedAsk | undefined {
  try {
    const raw: unknown = JSON.parse(Buffer.from(bytes).toString("utf8"));
    if (!isTextJSON(raw) || raw.v !== 1) return undefined;
    const { key, identity, invite } = raw;
    if (typeof key !== "string" || !isHexKey(key)) return undefined;
    if (typeof identity !== "string" || !isHexKey(identity)) return undefined;
    if (typeof invite !== "string" || !isHexKey(invite)) return undefined;
    const linkEnd = validLinkEnd(raw.linkEnd);
    return {
      v: 1,
      key: key.toLowerCase(),
      identity: identity.toLowerCase(),
      invite: invite.toLowerCase(),
      ...(linkEnd !== undefined && { linkEnd }),
    };
  } catch {
    return undefined;
  }
}

/** What a phone signs into the `/device.json` of a drive: the key of that drive. */
export function identityMessage(driveKey: string): Uint8Array {
  return Buffer.from(`justus-device/v1:${driveKey.toLowerCase()}`, "utf8");
}

export type DeviceIdentity =
  | { status: "verified"; identityKey: string }
  | { status: "unsigned" }
  | { status: "rejected" };

/** The identity in a `/device.json` read from the drive `driveKey`. Verified
 * (key lowercased) only when the identity signed this drive; unsigned when the
 * record names no identity or carries no proof (an older build); rejected when
 * the proof is malformed or does not verify. */
export function verifiedDeviceIdentity(
  text: string,
  options: { driveKey: string; verify: (proof: IdentityProof) => boolean },
): DeviceIdentity {
  try {
    const parsed = JSON.parse(text) as {
      identityKey?: unknown;
      identityPublicKey?: unknown;
      identitySig?: unknown;
    };
    const { identityKey, identityPublicKey, identitySig } = parsed;
    if (typeof identityKey !== "string" || !isHexKey(identityKey)) return { status: "unsigned" };
    if (identityPublicKey === undefined && identitySig === undefined) return { status: "unsigned" };
    if (
      typeof identityPublicKey !== "string" ||
      !isHexKey(identityPublicKey) ||
      typeof identitySig !== "string" ||
      !/^[0-9a-f]{128}$/i.test(identitySig)
    )
      return { status: "rejected" };
    const verified = options.verify({
      identityKey,
      publicKey: identityPublicKey,
      signature: identitySig,
      message: identityMessage(options.driveKey),
    });
    return verified
      ? { status: "verified", identityKey: identityKey.toLowerCase() }
      : { status: "rejected" };
  } catch {
    return { status: "unsigned" };
  }
}

/** The outbox in a `/requests.json`, or undefined when malformed or not version 1. */
export function parseRequestsFile(text: string): RequestsFile | undefined {
  try {
    const raw = JSON.parse(text) as { version?: unknown; requests?: unknown };
    if (raw.version !== 1 || !isTextJSON(raw.requests)) return undefined;
    return { version: 1, requests: raw.requests as RequestsFile["requests"] };
  } catch {
    return undefined;
  }
}

/** The join requests in a peer's outbox that target `shareKey`, or that were
 * made through `inviteCode`. Every field is the requester's own claim: shapes
 * are checked, never trusted. */
export function parseJoinRequests(
  text: string,
  target: { shareKey: string; folderId: string; folderName: string; inviteCode?: string },
): JoinRequest[] {
  const file = parseRequestsFile(text);
  if (!file) return [];
  const out: JoinRequest[] = [];
  for (const raw of Object.values(file.requests) as unknown[]) {
    if (!isTextJSON(raw)) continue;
    const req = raw as Record<string, unknown>;
    const viaInvite = target.inviteCode !== undefined && req.invite === target.inviteCode;
    if (req.shareKey !== target.shareKey && !viaInvite) continue;
    if (typeof req.requesterKey !== "string" || !isHexKey(req.requesterKey)) continue;
    out.push({
      requesterKey: req.requesterKey.toLowerCase(),
      requesterName: peerName(req.requesterName, "Unknown device"),
      folderId: target.folderId,
      folderName: peerName(req.folderName, target.folderName),
      shareKey: target.shareKey,
      requestedAt:
        typeof req.requestedAt === "number" && Number.isFinite(req.requestedAt)
          ? req.requestedAt
          : 0,
    });
  }
  return out;
}

/** The invite codes an outbox's requests were made through, with when. */
/** When one link the Admin made works: from its making to its end, ms since the epoch. */
export type LinkTime = {
  from: number;
  to: number;
  /** The name of the Admin who made the link; set only on links a new Admin inherited. */
  by?: string;
  /** When the Admin ended this link (ms). An ended link turns away every ask made with it. */
  ended?: number;
};

/** How far apart two phones' clocks may be. */
export const CLOCK_SLACK_MS = 10 * 60_000;

/** Whether an ask may reach the Admin, by the link it came through. */
export type AskLinkState = "works" | "ended" | "expired";

function inWindow(l: LinkTime, at: number): boolean {
  return l.from - CLOCK_SLACK_MS <= at && at <= l.to + CLOCK_SLACK_MS;
}

/** Whether an ask made at `at` through the link ending at `linkEnd` may reach the Admin.
 * No link times (albums from before them) let everything through. An ask that names a link
 * judges by that link alone; one that names none (older builds) by any window it falls in. */
export function askLinkState(
  links: readonly LinkTime[] | undefined,
  ask: { at: number; linkEnd?: number },
): AskLinkState {
  if (!links || links.length === 0) return "works";
  if (ask.linkEnd !== undefined) {
    const w = links.find((l) => l.to === ask.linkEnd);
    if (!w) return "expired";
    if (w.ended !== undefined) return "ended";
    return inWindow(w, ask.at) ? "works" : "expired";
  }
  if (links.some((l) => l.ended === undefined && inWindow(l, ask.at))) return "works";
  return links.some((l) => inWindow(l, ask.at)) ? "ended" : "expired";
}

export function invitesAsked(text: string): Array<{ code: string; requestedAt: number }> {
  const file = parseRequestsFile(text);
  if (!file) return [];
  const out: Array<{ code: string; requestedAt: number }> = [];
  for (const raw of Object.values(file.requests) as unknown[]) {
    if (!isTextJSON(raw)) continue;
    const req = raw as Record<string, unknown>;
    if (typeof req.invite !== "string" || !isHexKey(req.invite)) continue;
    if (typeof req.requestedAt !== "number" || !Number.isFinite(req.requestedAt)) continue;
    out.push({ code: req.invite, requestedAt: req.requestedAt });
  }
  return out;
}

/** The longest text of a membership note; a real one is about 500 characters. Peers control these bytes. */
export const MAX_MEMBERSHIP_NOTE_CHARS = 1024;

/** True for text short enough to be a membership note. The receiver checks the rest with `parseNote`. */
export function isNoteText(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_MEMBERSHIP_NOTE_CHARS;
}

/** The most albums one `help` names; one that names more is refused whole. */
export const MAX_HELPED_ALBUMS = 200;
/** The most asks a helper keeps in all, so also the most one `askers` lists. */
export const MAX_ASKERS = 200;
/** The most bytes the text of one card, ask or letter has. */
export const MAX_SIGNED_BYTES = 8 * 1024;
/** Lists of one person's computers with the same counter that are kept and passed on. */
export const MAX_DEVICE_LISTS = 4;
/** Shut-out computers kept for one person. One whose own word is kept is never dropped, also when there are more. */
export const MAX_SHUT_OUT = 100;
/**
 * Words of computers in one bundle: of those shut out, and of those on the lists. A phone lists and shuts out 70
 * in all, so only copies of one phone that went apart can come near it, with over 130 computers together.
 */
export const MAX_DEVICE_WORDS = MAX_SHUT_OUT + 32;
/** Answers about one new phone: of the phone it replaces, and of those the computer named before it. */
export const MAX_PHONE_ANSWERS = 16;
/** How many phones a person can lose one after the other. */
const MAX_PHONES_BEFORE = 16;
/** A word says little; without a limit of its own, a bundle could be made very large. */
const MAX_WORD_CHARS = 512;

/** What an Admin tells a joiner who asked through an invite code (`justus/answer/v1`). */
export type Answer =
  | {
      code: string;
      answer: "accepted";
      shareKey: string;
      movedFrom?: string[];
      /** The drive holding the lists when the album was handed on and `shareKey` is the first Admin's. */
      adminDrive?: string;
      /** The album's keyring drive (64 hex) when the album is encrypted: the asker reads its album keys there. */
      keyring?: string;
      /** The text of the joiner's "in" note, its `album` the discovery key of the share key. */
      note?: string;
    }
  | { code: string; answer: "declined"; askedAt?: number }
  /** The Admin handed the album on: `chain` signs the asker's code over to the new Admin's identity. */
  | {
      code: string;
      answer: "handedOver";
      chain: HandoverProof[];
      /** The ask this answers, so a later ask through the same code is told too. */
      askedAt?: number;
    }
  /** The code no longer works for this ask; `why` says which, when known. */
  | { code: string; answer: "linkOff"; askedAt: number; why?: LinkOffWhy }
  /** The Admin's phone has this ask and it waits on the Admin: the names the asker's screens show. Never a key. */
  | { code: string; answer: "received"; askedAt: number; albumName: string; ownerName: string };

/** True for the four reasons a link can stop working. */
export function isLinkOffWhy(value: unknown): value is LinkOffWhy {
  return (
    value === "expired" ||
    value === "turnedOff" ||
    value === "replaced" ||
    value === "albumDeleted" ||
    value === "ended"
  );
}

/** An answer off the wire, or undefined when it is malformed. */
export function parseAnswer(value: unknown): Answer | undefined {
  if (!isTextJSON(value)) return undefined;
  const {
    code,
    answer,
    shareKey,
    askedAt,
    movedFrom,
    adminDrive,
    why,
    albumName,
    ownerName,
    chain,
  } = value as {
    code?: unknown;
    chain?: unknown;
    answer?: unknown;
    shareKey?: unknown;
    askedAt?: unknown;
    movedFrom?: unknown;
    adminDrive?: unknown;
    why?: unknown;
    albumName?: unknown;
    ownerName?: unknown;
  };
  if (typeof code !== "string" || !isHexKey(code)) return undefined;
  if (answer === "handedOver") {
    const proofs = parseProofChain(chain);
    return proofs ? { code, answer, chain: proofs } : undefined;
  }
  if (answer === "received") {
    if (typeof askedAt !== "number" || !Number.isFinite(askedAt)) return undefined;
    if (typeof albumName !== "string" || typeof ownerName !== "string") return undefined;
    return {
      code,
      answer,
      askedAt,
      albumName: peerName(albumName, ""),
      ownerName: peerName(ownerName, ""),
    };
  }
  if (answer === "declined") {
    return typeof askedAt === "number" && Number.isFinite(askedAt)
      ? { code, answer, askedAt }
      : { code, answer };
  }
  if (answer === "linkOff") {
    if (typeof askedAt !== "number" || !Number.isFinite(askedAt)) return undefined;
    // An unknown reason (a future one) reads generic; the answer still stands.
    return isLinkOffWhy(why) ? { code, answer, askedAt, why } : { code, answer, askedAt };
  }
  if (answer === "accepted" && typeof shareKey === "string" && isHexKey(shareKey)) {
    const moved =
      Array.isArray(movedFrom) &&
      movedFrom.length > 0 &&
      movedFrom.every((k): k is string => typeof k === "string" && isHexKey(k));
    const handed =
      typeof adminDrive === "string" && isHexKey(adminDrive) && adminDrive !== shareKey
        ? { adminDrive }
        : {};
    const keyringText: unknown = value.keyring;
    const keyringField =
      typeof keyringText === "string" && isHexKey(keyringText)
        ? { keyring: keyringText.toLowerCase() }
        : {};
    return {
      code,
      answer,
      shareKey,
      ...(moved ? { movedFrom } : {}),
      ...handed,
      ...keyringField,
      ...(isNoteText(value.note) ? { note: value.note } : {}),
    };
  }
  return undefined;
}

/** Shown when a peer's invite names no album. */
export const DEFAULT_ASK_ALBUM = "this album";
/** Shown when a peer's invite names no Admin. */
export const DEFAULT_ASK_OWNER = "the Admin";

/** Messages between an Admin and a friend about an album invite. `code` is the album's invite code, never a key; `album` is an album key's discovery key. */
export type FriendMessage =
  | {
      kind: "offer";
      code: string;
      albumName: string;
      ownerName: string;
      others?: OfferOthers;
      /** Set when the Admin moved the album: `from` are the keys it had before. */
      move?: MoveOffer;
    }
  | { kind: "offerSeen"; code: string }
  | { kind: "offerRefused"; code: string }
  | { kind: "offerWithdrawn"; code: string }
  | { kind: "offerTaken"; code: string }
  /** The friend declined the invite with this code (sent when it is declined, and again for each invite re-sent with it). */
  | { kind: "offerDeclined"; code: string }
  /** The Admin's phone handled `offerDeclined`; the friend can stop answering that code. */
  | { kind: "offerDeclinedSeen"; code: string }
  /** The sender deleted its copy (it was removed, or the Admin deleted the album) of the album whose key (the old one, after a Remove) has this discovery key. */
  | { kind: "copyDeleted"; album: string }
  /** The Admin's phone handled `copyDeleted` for `album`; the sender can stop telling it. */
  | { kind: "copyDeletedSeen"; album: string }
  /** Next Admin to the Admin: the next Admin's phone is the Admin now. */
  | { kind: "handoverDone"; album: string }
  /** `note` is the text of a membership note, its `album` the discovery key of the share key. */
  | { kind: "membershipNote"; note: string }
  /** The Admin to their helper: their card, and every album the helper takes asks for. The whole set: an album not in it is over. `over`: asks the helper need not keep, as nobody can open them or their asker is in the album. The answer to it names its `id`. */
  | { kind: "help"; card: Signed; albums: HelpedAlbum[]; over?: OverAsk[]; id?: number }
  /** An asker to every phone they are connected to but the Admin's: do you help the Admin of the link with this topic (see `inviteTopic`)? The topic does not give the code away, but whoever has it can find the helper. */
  | { kind: "cardWanted"; topic: string }
  /** The helper to the asker: the Admin's card. */
  | ({ kind: "card" } & Signed)
  /** An ask the asker signed, on its way to the Admin through the helper. */
  | ({ kind: "ask" } & Signed)
  /** The helper to the Admin: everybody whose ask it keeps. `helpId`: this answers the `help` with that id, and is not one that was under way already. */
  | { kind: "askers"; askers: Asker[]; helpId?: number }
  /** An answer the Admin signed, on its way to the asker through the helper. */
  | ({ kind: "letter" } & Signed)
  /** Somebody accepts this phone's friend link. `topic` names the link, `proof` shows they have it. Rules in friends/friend-link-messages.ts. */
  | { kind: "friendAccept"; topic: string; proof: string; name: string }
  /** The two are friends, and meet on the topic `meeting` from now on. */
  | { kind: "friendConfirmed"; topic: string; proof: string; meeting: string }
  /** The friend link does not work any more, or not for them. */
  | { kind: "friendLinkOff"; topic: string; proof: string }
  /** Which computers are a person's. Anybody may pass it on: the texts are signed. Rules in devices/known-devices.ts. */
  | ({ kind: "devices" } & DeviceBundle)
  /** A computer named a new phone for its person, and what phones said to it. Rules in new-phone/new-phones.ts. */
  | ({ kind: "newPhone" } & NewPhoneNews)
  /** A new phone to the Admin: this is its own drive in the album, for the album's lists. `album` is the discovery key of the share key. Rules in new-phone/album-places.ts. */
  | { kind: "newPhoneDrive"; album: string; drive: string }
  /** A new phone took the place of an album's Admin, and keeps the lists on this drive. Anybody in the album may pass it on. Rules in new-phone/admin-takeover.ts. */
  | ({ kind: "adminDrive" } & Signed)
  /** A new phone brings the code a computer shows for it. `topic` names the code, `proof` shows they have it. Rules in new-phone/new-phone-code.ts. */
  | { kind: "newPhoneClaim"; topic: string; proof: string }
  /** The computer says how it would name the phone, shows whose computer it is, and says where the two meet from now on and what its person is called. It signed nothing yet. */
  | {
      kind: "newPhoneOffer";
      topic: string;
      proof: string;
      text: NewPhoneText;
      devices: DeviceBundle;
      /** The namings before it, when this is not the first phone that was lost. The oldest first. */
      before: NewPhoneNews[];
      meeting: string;
      name: string;
    }
  /** The phone agrees: it signed the text of the offer. */
  | { kind: "newPhoneAgreed"; topic: string; proof: string; byPhone: Signed }
  /** The computer signed the same text, and saved both. */
  | { kind: "newPhoneNamed"; topic: string; proof: string; named: Signed }
  /** The code ran out, or it cannot be used. */
  | { kind: "newPhoneCodeOff"; topic: string; proof: string; why: "tooOld" | "used" }
  /** A phone brings the code a computer shows. `topic` names the code, `proof` shows they have it. Rules in devices/computer-code.ts. */
  | { kind: "computerClaim"; topic: string; proof: string; name: string }
  /** The computer says that it belongs to this phone's person, and where the two meet from now on. */
  | {
      kind: "computerIsYours";
      topic: string;
      proof: string;
      word: Signed;
      meeting: string;
      name: string;
    }
  /** The code ran out, or somebody else used it first. */
  | { kind: "computerCodeOff"; topic: string; proof: string; why: "tooOld" | "used" }
  /** The phone gives its own computer an album, and again when something in it changed. Rules in devices/computer-albums.ts. */
  | { kind: "yourAlbum"; album: GivenAlbum }
  /** The person left the album or deleted it, says their phone. */
  | { kind: "yourAlbumGone"; id: string; shareKey: string }
  /** What the person calls themselves and their friends, says their phone. `removed`: friends they took off their list. */
  | { kind: "yourPeople"; name: string; friends: NamedPerson[]; removed: string[] }
  /** The computer has the album, and lacks this many of its photos. */
  | { kind: "albumKept"; id: string; photosLeft: number }
  /** The computer heard that the album is gone. */
  | { kind: "albumGoneHeard"; id: string };

/** A friend, by the name the person gave them. */
export type NamedPerson = { identity: string; name: string };

/** What a computer needs to get one of its person's albums from everybody in it. */
export type GivenAlbum = {
  /** The album's id on the phone. It stays when the album goes on with new drives. */
  id: string;
  name: string;
  shareKey: string;
  /** The Admin's identity. */
  admin: string;
  /** Where the lists are, when the album was handed on: `shareKey` is the first Admin's. */
  adminDrive?: string;
  /** Newest first. Empty for a plain album. */
  keys: readonly AlbumKey[];
  /** The person's own drive in the album. */
  ownDrive: string;
  /** The text of the newest note about the person in this album. */
  note?: string;
};

/** One person's newest list of computers, and the words of those computers. More than one list when two say different things under one counter. Texts in devices/device-texts.ts. */
export type DeviceBundle = { person: string; lists: readonly Signed[]; words: readonly Signed[] };

/** A computer's naming of a new phone: one text, signed by the computer and by the phone, and the answers of others. */
export type NewPhoneNews = { byComputer: Signed; byPhone: Signed; answers: readonly Signed[] };

/** One album in a `help`: its share key's discovery key, and the code of its invite link. */
export type HelpedAlbum = { album: string; code: string };

/** One ask of `identity` through `code`; a newer one of theirs is another ask. */
export type OverAsk = { code: string; identity: string; askedAt: number };

/** Somebody whose ask through `code` the helper keeps. `kept`: the signature of the Admin's letter it can hand them. A yes brings the versions of the album's lists and keyring the helper has whole. */
export type Asker = {
  code: string;
  identity: string;
  kept?: string;
  listsVersion?: number;
  keyringVersion?: number;
};

/** A card, an ask or a letter: `text` is the exact text that was signed. Rules in membership/letters.ts. */
export type Signed = { text: string } & IdentitySignature;

export type MoveOffer = { from: string[]; role: "member" | "reader" };

/** A `move` off the wire, or undefined when it is not fully valid. */
function parseMove(value: unknown): MoveOffer | undefined {
  if (!isTextJSON(value)) return undefined;
  const { from, role } = value;
  if (role !== "member" && role !== "reader") return undefined;
  if (!Array.isArray(from) || from.length < 1 || from.length > 10) return undefined;
  if (!from.every((k) => typeof k === "string" && isHexKey(k))) return undefined;
  return { from: from as string[], role };
}

/** The `others` of an invite, off the wire or off disk. A bad list reads as
 * none, so it never hides the invite it came with. */
export function parseOthers(value: unknown): OfferOthers | undefined {
  if (!isTextJSON(value)) return undefined;
  const { count, people } = value;
  if (typeof count !== "number" || !Number.isInteger(count)) return undefined;
  if (count < 1 || count > MAX_OFFER_COUNT || !Array.isArray(people)) return undefined;
  const listed: OfferPerson[] = [];
  for (const entry of people.slice(0, MAX_OFFER_PEOPLE) as unknown[]) {
    if (!isTextJSON(entry)) continue;
    const name = peerName(entry.name, "");
    const identity =
      typeof entry.identity === "string" && isHexKey(entry.identity) ? entry.identity : undefined;
    if (name || identity) listed.push({ name, ...(identity ? { identity } : {}) });
  }
  return { count: Math.max(count, listed.length), people: listed };
}

/** Everything the answer channel carries. The hold and format messages are read by their own parsers in `originals/`. */
export type ChannelMessage = Answer | FriendMessage | HoldAsk | HoldAnswer | FormatMessage;

/** True for a value that belongs to {@link parseFriendMessage}, not {@link parseAnswer}. */
export function isFriendMessageShape(value: unknown): boolean {
  return isTextJSON(value) && typeof value.kind === "string";
}

type CodeOnlyKind =
  | "offerSeen"
  | "offerRefused"
  | "offerWithdrawn"
  | "offerTaken"
  | "offerDeclined"
  | "offerDeclinedSeen";

function isCodeOnlyKind(kind: unknown): kind is CodeOnlyKind {
  return (
    kind === "offerSeen" ||
    kind === "offerRefused" ||
    kind === "offerWithdrawn" ||
    kind === "offerTaken" ||
    kind === "offerDeclined" ||
    kind === "offerDeclinedSeen"
  );
}

type Entry = { [field: string]: unknown };

interface ParseAllOptions<T> {
  most: number;
  read: (entry: Entry) => T | undefined;
}

/** Every entry of a list off the wire or off disk, or undefined when it is longer than `most` or one entry cannot be read. */
export function parseAll<T>(value: unknown, options: ParseAllOptions<T>): T[] | undefined {
  if (!Array.isArray(value) || value.length > options.most) return undefined;
  const out: T[] = [];
  const entries: unknown[] = value;
  for (const entry of entries) {
    const read = isTextJSON(entry) ? options.read(entry) : undefined;
    if (read === undefined) return undefined;
    out.push(read);
  }
  return out;
}

export function readHelpedAlbum(entry: Entry): HelpedAlbum | undefined {
  const { album, code } = entry;
  if (!isHexOf(album, 64) || !isHexOf(code, 64)) return undefined;
  return { album: album.toLowerCase(), code: code.toLowerCase() };
}

function isCount(value: unknown): value is number | undefined {
  return value === undefined || (Number.isSafeInteger(value) && Number(value) >= 0);
}

function readAsker(entry: Entry): Asker | undefined {
  const { code, identity, kept, listsVersion, keyringVersion } = entry;
  if (!isHexOf(code, 64) || !isHexOf(identity, 64)) return undefined;
  const asker = { code: code.toLowerCase(), identity: identity.toLowerCase() };
  if (kept === undefined) return asker;
  if (!isHexOf(kept, 128)) return undefined;
  if (!isCount(listsVersion) || !isCount(keyringVersion)) return undefined;
  return {
    ...asker,
    kept: kept.toLowerCase(),
    ...(listsVersion === undefined ? {} : { listsVersion }),
    ...(keyringVersion === undefined ? {} : { keyringVersion }),
  };
}

function readOverAsk(entry: Entry): OverAsk | undefined {
  const { code, identity, askedAt } = entry;
  if (!isHexOf(code, 64) || !isHexOf(identity, 64)) return undefined;
  if (typeof askedAt !== "number" || !Number.isFinite(askedAt)) return undefined;
  return { code: code.toLowerCase(), identity: identity.toLowerCase(), askedAt };
}

/** The signed text in `value`, or undefined when a field is wrong or the text is too long. The signature is not checked: membership/letters.ts does. */
export function parseSigned(value: unknown): Signed | undefined {
  if (!isTextJSON(value)) return undefined;
  const { text, publicKey, signature } = value;
  if (typeof text !== "string" || Buffer.byteLength(text, "utf8") > MAX_SIGNED_BYTES) {
    return undefined;
  }
  if (!isHexOf(publicKey, 64) || !isHexOf(signature, 128)) return undefined;
  return { text, publicKey: publicKey.toLowerCase(), signature: signature.toLowerCase() };
}

interface ReadSignedOptions {
  most: number;
}

function readAllSigned(value: unknown, options: ReadSignedOptions): Signed[] | undefined {
  return parseAll(value, { most: options.most, read: parseSigned });
}

/** Undefined when it has another shape. Checks no signature. */
export function readDeviceBundle(value: unknown): DeviceBundle | undefined {
  if (!isTextJSON(value)) return undefined;
  const { person } = value;
  const lists = readAllSigned(value.lists, { most: MAX_DEVICE_LISTS });
  const words = readAllSigned(value.words, { most: MAX_DEVICE_WORDS });
  if (!isHexOf(person, 64) || lists === undefined) return undefined;
  const isTooLong = words?.some(({ text }) => text.length > MAX_WORD_CHARS) ?? true;
  if (words === undefined || isTooLong) return undefined;
  return { person: person.toLowerCase(), lists, words };
}

function keyOf(value: unknown): string | undefined {
  return typeof value === "string" && isHexKey(value) ? value.toLowerCase() : undefined;
}

/** How a computer names a new phone; undefined unless that is about three devices. */
export function readNewPhoneText(raw: Entry): NewPhoneText | undefined {
  const { counter } = raw;
  const old = keyOf(raw.old);
  const phone = keyOf(raw.phone);
  const computer = keyOf(raw.computer);
  const isNamed = old !== undefined && phone !== undefined && computer !== undefined;
  if (!isNamed || typeof counter !== "number") return undefined;
  if (!Number.isSafeInteger(counter) || counter < 1) return undefined;
  const isThreeDevices = new Set([old, phone, computer]).size === 3;
  return isThreeDevices ? { v: 1, old, phone, computer, counter } : undefined;
}

/** Undefined when it has another shape. Checks no signature. */
export function readNewPhoneNews(value: unknown): NewPhoneNews | undefined {
  if (!isTextJSON(value)) return undefined;
  const byComputer = parseSigned(value.byComputer);
  const byPhone = parseSigned(value.byPhone);
  const answers = readAllSigned(value.answers, { most: MAX_PHONE_ANSWERS });
  const texts = [byComputer, byPhone, ...(answers ?? [])].map((signed) => signed?.text.length ?? 0);
  const isWhole = byComputer !== undefined && byPhone !== undefined && answers !== undefined;
  const isTooLong = texts.some((length) => length > MAX_WORD_CHARS);
  return isWhole && !isTooLong ? { byComputer, byPhone, answers } : undefined;
}

type FriendLinkKind = "friendAccept" | "friendConfirmed" | "friendLinkOff";

function isFriendLinkKind(kind: unknown): kind is FriendLinkKind {
  return kind === "friendAccept" || kind === "friendConfirmed" || kind === "friendLinkOff";
}

function readFriendLinkMessage(kind: FriendLinkKind, entry: Entry): FriendMessage | undefined {
  const { topic, proof, name, meeting } = entry;
  if (!isHexOf(topic, 64) || !isHexOf(proof, 64)) return undefined;
  const base = { topic: topic.toLowerCase(), proof: proof.toLowerCase() };
  if (kind === "friendLinkOff") return { kind, ...base };
  if (kind === "friendAccept") return { kind, ...base, name: peerName(name, "New friend") };
  return isHexOf(meeting, 64) ? { kind, ...base, meeting: meeting.toLowerCase() } : undefined;
}

/** Friends a computer keeps for its person, and as many they took off their list. */
export const MAX_KEPT_FRIENDS = 2_000;

export function readNamedPeople(value: unknown): NamedPerson[] {
  if (!Array.isArray(value)) return [];
  const sent: unknown[] = value.slice(0, MAX_KEPT_FRIENDS);
  return sent.flatMap((each) => {
    if (!isTextJSON(each)) return [];
    const { identity } = each;
    const name = peerName(each.name, "");
    return isHexOf(identity, 64) && name !== "" ? [{ identity: identity.toLowerCase(), name }] : [];
  });
}

export function readIdentities(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const sent: unknown[] = value.slice(0, MAX_KEPT_FRIENDS);
  return sent.flatMap((each) => {
    return isHexOf(each, 64) ? [each.toLowerCase()] : [];
  });
}

type ComputerAlbumKind = "yourAlbum" | "yourAlbumGone" | "albumKept" | "albumGoneHeard";

function isComputerAlbumKind(kind: unknown): kind is ComputerAlbumKind {
  const isPhones = kind === "yourAlbum" || kind === "yourAlbumGone";
  return isPhones || kind === "albumKept" || kind === "albumGoneHeard";
}

/** A local id is short; the longest album name a phone sends is far below the wire's own limit. */
const MAX_ALBUM_ID_CHARS = 64;

function readAlbumId(value: unknown): string | undefined {
  const isId = typeof value === "string" && value.length > 0 && value.length <= MAX_ALBUM_ID_CHARS;
  return isId ? value : undefined;
}

/** An album for a computer, from the wire or from its own disk. Undefined when a needed part is not there. */
export function readGivenAlbum(value: unknown): GivenAlbum | undefined {
  if (!isTextJSON(value)) return undefined;
  const { shareKey, admin, adminDrive, ownDrive, note } = value;
  const id = readAlbumId(value.id);
  if (id === undefined) return undefined;
  const isWhole = isHexOf(shareKey, 64) && isHexOf(admin, 64) && isHexOf(ownDrive, 64);
  if (!isWhole) return undefined;
  return {
    id,
    name: peerName(value.name, "Album"),
    shareKey: shareKey.toLowerCase(),
    admin: admin.toLowerCase(),
    ...(isHexOf(adminDrive, 64) ? { adminDrive: adminDrive.toLowerCase() } : {}),
    keys: parseAlbumKeys(value.keys),
    ownDrive: ownDrive.toLowerCase(),
    ...(typeof note === "string" ? { note } : {}),
  };
}

function readPhotosLeft(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function readComputerAlbumMessage(
  kind: ComputerAlbumKind,
  entry: Entry,
): FriendMessage | undefined {
  if (kind === "yourAlbum") {
    const album = readGivenAlbum(entry.album);
    return album && { kind, album };
  }
  const id = readAlbumId(entry.id);
  if (id === undefined) return undefined;
  switch (kind) {
    case "albumGoneHeard":
      return { kind, id };
    case "albumKept": {
      const photosLeft = readPhotosLeft(entry.photosLeft);
      return photosLeft === undefined ? undefined : { kind, id, photosLeft };
    }
    case "yourAlbumGone": {
      const { shareKey } = entry;
      return isHexOf(shareKey, 64) ? { kind, id, shareKey: shareKey.toLowerCase() } : undefined;
    }
  }
}

type ComputerCodeKind = "computerClaim" | "computerIsYours" | "computerCodeOff";

function isComputerCodeKind(kind: unknown): kind is ComputerCodeKind {
  return kind === "computerClaim" || kind === "computerIsYours" || kind === "computerCodeOff";
}

function readComputerCodeMessage(kind: ComputerCodeKind, entry: Entry): FriendMessage | undefined {
  const { topic, proof, why, name, meeting } = entry;
  if (!isHexOf(topic, 64) || !isHexOf(proof, 64)) return undefined;
  const base = { topic: topic.toLowerCase(), proof: proof.toLowerCase() };
  if (kind === "computerClaim") return { kind, ...base, name: peerName(name, "") };
  if (kind === "computerCodeOff") {
    return why === "tooOld" || why === "used" ? { kind, ...base, why } : undefined;
  }
  const word = parseSigned(entry.word);
  if (word === undefined || !isHexOf(meeting, 64)) return undefined;
  const shown = peerName(name, "Computer");
  return { kind, ...base, word, meeting: meeting.toLowerCase(), name: shown };
}

const NEW_PHONE_CODE_KINDS = [
  "newPhoneClaim",
  "newPhoneOffer",
  "newPhoneAgreed",
  "newPhoneNamed",
  "newPhoneCodeOff",
] as const;

type NewPhoneCodeKind = (typeof NEW_PHONE_CODE_KINDS)[number];

export function isNewPhoneCodeKind(kind: unknown): kind is NewPhoneCodeKind {
  return NEW_PHONE_CODE_KINDS.some((each) => each === kind);
}

function readNewPhoneCodeMessage(kind: NewPhoneCodeKind, entry: Entry): FriendMessage | undefined {
  const { topic, proof, why, name, meeting } = entry;
  if (!isHexOf(topic, 64) || !isHexOf(proof, 64)) return undefined;
  const base = { topic: topic.toLowerCase(), proof: proof.toLowerCase() };
  if (kind === "newPhoneClaim") return { kind, ...base };
  if (kind === "newPhoneCodeOff") {
    return why === "tooOld" || why === "used" ? { kind, ...base, why } : undefined;
  }
  if (kind === "newPhoneAgreed") {
    const byPhone = parseSigned(entry.byPhone);
    return byPhone && { kind, ...base, byPhone };
  }
  if (kind === "newPhoneNamed") {
    const named = parseSigned(entry.named);
    return named && { kind, ...base, named };
  }
  const { text: offered, before } = entry;
  const isKnown = isTextJSON(offered) && offered.v === 1;
  const text = isKnown ? readNewPhoneText(offered) : undefined;
  const devices = readDeviceBundle(entry.devices);
  const isWhole = text !== undefined && devices !== undefined && isHexOf(meeting, 64);
  if (!isWhole) return undefined;
  if (!Array.isArray(before) || before.length > MAX_PHONES_BEFORE) return undefined;
  return {
    kind,
    ...base,
    text,
    devices,
    before: before.flatMap((each: unknown) => readNewPhoneNews(each) ?? []),
    meeting: meeting.toLowerCase(),
    name: peerName(name, ""),
  };
}

/** A friend message off the wire, or undefined when it is malformed. */
export function parseFriendMessage(value: unknown): FriendMessage | undefined {
  if (!isTextJSON(value)) return undefined;
  const { kind, code, albumName, ownerName, album } = value;
  if (kind === "handoverDone") {
    return typeof album === "string" && isHexKey(album)
      ? { kind, album: album.toLowerCase() }
      : undefined;
  }
  if (kind === "copyDeleted" || kind === "copyDeletedSeen") {
    return typeof album === "string" && isHexKey(album) ? { kind, album } : undefined;
  }
  if (kind === "membershipNote") {
    return isNoteText(value.note) ? { kind, note: value.note } : undefined;
  }
  if (kind === "help") {
    const card = parseSigned(value.card);
    const albums = parseAll(value.albums, { most: MAX_HELPED_ALBUMS, read: readHelpedAlbum });
    const { id } = value;
    if (card === undefined || albums === undefined || !isCount(id)) return undefined;
    const help = { kind, card, albums, ...(id === undefined ? {} : { id }) } as const;
    if (value.over === undefined) return help;
    const over = parseAll(value.over, { most: MAX_ASKERS, read: readOverAsk });
    return over && { ...help, over };
  }
  if (kind === "cardWanted") {
    const { topic } = value;
    return isHexOf(topic, 64) ? { kind, topic: topic.toLowerCase() } : undefined;
  }
  if (kind === "askers") {
    const askers = parseAll(value.askers, { most: MAX_ASKERS, read: readAsker });
    const { helpId } = value;
    if (askers === undefined || !isCount(helpId)) return undefined;
    return { kind, askers, ...(helpId === undefined ? {} : { helpId }) };
  }
  if (kind === "card" || kind === "ask" || kind === "letter" || kind === "adminDrive") {
    const signed = parseSigned(value);
    return signed && { kind, ...signed };
  }
  if (isFriendLinkKind(kind)) return readFriendLinkMessage(kind, value);
  if (isComputerCodeKind(kind)) return readComputerCodeMessage(kind, value);
  if (isComputerAlbumKind(kind)) return readComputerAlbumMessage(kind, value);
  if (isNewPhoneCodeKind(kind)) return readNewPhoneCodeMessage(kind, value);
  if (kind === "yourPeople") {
    const friends = readNamedPeople(value.friends);
    return {
      kind,
      name: peerName(value.name, ""),
      friends,
      removed: readIdentities(value.removed),
    };
  }
  if (kind === "devices") {
    const bundle = readDeviceBundle(value);
    return bundle && { kind, ...bundle };
  }
  if (kind === "newPhone") {
    const news = readNewPhoneNews(value);
    return news && { kind, ...news };
  }
  if (kind === "newPhoneDrive") {
    const { drive } = value;
    if (!isHexOf(album, 64) || !isHexOf(drive, 64)) return undefined;
    return { kind, album: album.toLowerCase(), drive: drive.toLowerCase() };
  }
  if (typeof code !== "string" || !isHexKey(code)) return undefined;
  if (kind === "offer") {
    const others = parseOthers(value.others);
    const base = {
      kind,
      code,
      albumName: peerName(albumName, DEFAULT_ASK_ALBUM),
      ownerName: peerName(ownerName, DEFAULT_ASK_OWNER),
      ...(others ? { others } : {}),
    } as const;
    if (value.move === undefined) return base;
    // An offer with a bad move must not show as a plain invite.
    const move = parseMove(value.move);
    return move ? { ...base, move } : undefined;
  }
  if (isCodeOnlyKind(kind)) return { kind, code };
  return undefined;
}

/** What the Admin who hands an album on leaves at `/admin.json` of the drive that holds the lists. */
export type AdminNote = {
  version: 1;
  /** The next Admin's own album drive and identity drive, 64 hex each. */
  next: { key: string; identity: string; name: string };
  at: number;
};

/** The note in an `/admin.json` text. Missing or malformed reads as none; a version other than 1 reads as none and calls `onUnsupported`. */
export function parseAdminNote(
  text: string | null | undefined,
  onUnsupported?: () => void,
): AdminNote | undefined {
  if (text === null || text === undefined) return undefined;
  try {
    const parsed = JSON.parse(text) as unknown;
    if (!isTextJSON(parsed)) return undefined;
    if (parsed.version !== 1) {
      if (typeof parsed.version === "number" && parsed.version > 1) onUnsupported?.();
      return undefined;
    }
    const { next, at } = parsed;
    if (!isTextJSON(next) || typeof at !== "number" || !Number.isFinite(at)) return undefined;
    if (typeof next.key !== "string" || !isHexKey(next.key)) return undefined;
    if (typeof next.identity !== "string" || !isHexKey(next.identity)) return undefined;
    return {
      version: 1,
      next: {
        key: next.key.toLowerCase(),
        identity: next.identity.toLowerCase(),
        name: peerName(next.name, DEFAULT_ASK_OWNER),
      },
      at,
    };
  } catch {
    return undefined;
  }
}

/** One signature: identity `from` signed the code over to identity `to`. All hex, lowercased. */
export type HandoverProof = { from: string; to: string; publicKey: string; signature: string };

/** Longest run of Admins one album follows, and of links in one proof chain. */
export const MAX_ADMIN_CHAIN = 16;
/** Most invite links, retired codes and proof chains one handover carries. */
export const MAX_HANDOVER_CODES = 50;
/** Most answers one handover carries. */
export const MAX_HANDOVER_ANSWERS = 1000;

/** Someone an Admin removed: the name they had in the album, when (ms since the epoch), and who removed them. `by` is absent when this phone did; a handover fills it. */
export type Removal = { name: string; at: number; by?: string };

/** Removals by phone identity off the wire or the saved state; undefined when any entry is malformed. */
export function parseRemovals(value: unknown): Record<string, Removal> | undefined {
  if (!isTextJSON(value)) return undefined;
  const out: Record<string, Removal> = {};
  for (const [id, raw] of Object.entries(value)) {
    if (!isHexKey(id) || !isTextJSON(raw)) return undefined;
    const name = peerName(raw.name, "");
    if (name === "") return undefined;
    if (typeof raw.at !== "number" || !Number.isFinite(raw.at)) return undefined;
    if (raw.by !== undefined && typeof raw.by !== "string") return undefined;
    out[id.toLowerCase()] =
      raw.by === undefined
        ? { name, at: raw.at }
        : { name, at: raw.at, by: peerName(raw.by, DEFAULT_ASK_OWNER) };
  }
  return out;
}

/** How long the Admin's phone shows "Declined Ben at 09:40": 7 days from the No. */
export const DECLINE_SHOWN_MS = 7 * 24 * 60 * 60_000;

/** A No this phone sent: the request's key, the name it asked with, when the No was sent (ms since the epoch) and the link end it claimed. Kept on this phone only, never handed over. */
export type Decline = { requesterKey: string; name: string; at: number; linkEnd?: number };

/** Declines by phone identity from the saved state; undefined when any entry is malformed. */
export function parseDeclines(value: unknown): Record<string, Decline> | undefined {
  if (!isTextJSON(value)) return undefined;
  const out: Record<string, Decline> = {};
  for (const [id, raw] of Object.entries(value)) {
    if (!isHexKey(id) || !isTextJSON(raw)) return undefined;
    const { requesterKey, name, at, linkEnd } = raw;
    if (typeof requesterKey !== "string" || !isHexKey(requesterKey)) return undefined;
    if (typeof name !== "string") return undefined;
    if (typeof at !== "number" || !Number.isFinite(at)) return undefined;
    const decline: Decline = {
      requesterKey: requesterKey.toLowerCase(),
      name: peerName(name, ""),
      at,
    };
    if (linkEnd !== undefined) {
      if (typeof linkEnd !== "number" || !Number.isFinite(linkEnd)) return undefined;
      decline.linkEnd = linkEnd;
    }
    out[id.toLowerCase()] = decline;
  }
  return out;
}

/** Everything the next Admin needs from the Admin's phone that is not on a drive. */
export type HandoverPackage = {
  fromName: string;
  invite: { code: string; links?: LinkTime[] };
  retiredInvites?: string[];
  retiredWhy?: Record<string, "turnedOff" | "replaced">;
  answers?: Record<string, "accepted" | "declined">;
  declinedAsks?: Record<string, number>;
  /** Who the album's Admins removed; `by` is always set. */
  removals?: Record<string, Removal>;
  /** One per code in `invite` and `retiredInvites`. */
  chains: Record<string, HandoverProof[]>;
};

/** The bytes an Admin signs to hand `code` to identity `to`. */
export function handoverMessage(code: string, to: string): Uint8Array {
  return Buffer.from(`justus-handover/v1:${code.toLowerCase()}:${to.toLowerCase()}`, "utf8");
}

const isHexOf = (value: unknown, length: number): value is string =>
  typeof value === "string" && new RegExp(`^[0-9a-f]{${length}}$`, "i").test(value);

export function parseProofChain(value: unknown): HandoverProof[] | undefined {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_ADMIN_CHAIN) return undefined;
  const out: HandoverProof[] = [];
  for (const raw of value as unknown[]) {
    if (!isTextJSON(raw)) return undefined;
    const { from, to, publicKey, signature } = raw;
    if (!isHexOf(from, 64) || !isHexOf(to, 64) || !isHexOf(publicKey, 64)) return undefined;
    if (!isHexOf(signature, 128)) return undefined;
    out.push({
      from: from.toLowerCase(),
      to: to.toLowerCase(),
      publicKey: publicKey.toLowerCase(),
      signature: signature.toLowerCase(),
    });
  }
  return out;
}

/** True when `chain` hands `code` on from identity `from` to identity `to`: it holds a link from `from`, each link after it starts where the one before ended, the last ends at `to`, and every link verifies. */
export function chainReaches(
  chain: readonly HandoverProof[],
  options: {
    code: string;
    from: string;
    to: string;
    verify: (proof: IdentityProof) => boolean;
  },
): boolean {
  if (chain.length < 1 || chain.length > MAX_ADMIN_CHAIN) return false;
  const from = options.from.toLowerCase();
  const start = chain.findIndex((link) => link.from.toLowerCase() === from);
  if (start < 0) return false;
  for (let i = start; i < chain.length - 1; i++) {
    if (chain[i].to.toLowerCase() !== chain[i + 1].from.toLowerCase()) return false;
  }
  if (chain[chain.length - 1].to.toLowerCase() !== options.to.toLowerCase()) return false;
  return chain.every((link) =>
    options.verify({
      identityKey: link.from,
      publicKey: link.publicKey,
      signature: link.signature,
      message: handoverMessage(options.code, link.to),
    }),
  );
}

function parseLinkTimes(value: unknown): LinkTime[] | undefined {
  if (!Array.isArray(value) || value.length > MAX_HANDOVER_CODES) return undefined;
  const out: LinkTime[] = [];
  for (const raw of value as unknown[]) {
    if (!isTextJSON(raw)) return undefined;
    if (typeof raw.from !== "number" || !Number.isFinite(raw.from)) return undefined;
    if (typeof raw.to !== "number" || !Number.isFinite(raw.to)) return undefined;
    out.push({
      from: raw.from,
      to: raw.to,
      ...(typeof raw.by === "string" ? { by: peerName(raw.by, DEFAULT_ASK_OWNER) } : {}),
      ...(typeof raw.ended === "number" && Number.isFinite(raw.ended) ? { ended: raw.ended } : {}),
    });
  }
  return out;
}

/** A handover package off the wire, or undefined when any part of it is malformed or over its cap. */
export function parseHandoverPackage(value: unknown): HandoverPackage | undefined {
  if (!isTextJSON(value)) return undefined;
  const { invite, retiredInvites, retiredWhy, answers, declinedAsks, removals, chains } = value;
  if (!isTextJSON(invite) || typeof invite.code !== "string" || !isHexKey(invite.code)) {
    return undefined;
  }
  const code = invite.code.toLowerCase();
  const out: HandoverPackage = {
    fromName: peerName(value.fromName, DEFAULT_ASK_OWNER),
    invite: { code },
    chains: {},
  };
  if (invite.links !== undefined) {
    const links = parseLinkTimes(invite.links);
    if (!links) return undefined;
    out.invite.links = links;
  }
  const codes = new Set([code]);
  if (retiredInvites !== undefined) {
    if (!Array.isArray(retiredInvites) || retiredInvites.length > MAX_HANDOVER_CODES) {
      return undefined;
    }
    const retired: string[] = [];
    for (const c of retiredInvites as unknown[]) {
      if (typeof c !== "string" || !isHexKey(c)) return undefined;
      retired.push(c.toLowerCase());
      codes.add(c.toLowerCase());
    }
    out.retiredInvites = retired;
  }
  if (retiredWhy !== undefined) {
    if (!isTextJSON(retiredWhy) || Object.keys(retiredWhy).length > MAX_HANDOVER_CODES) {
      return undefined;
    }
    const why: Record<string, "turnedOff" | "replaced"> = {};
    for (const [c, w] of Object.entries(retiredWhy)) {
      if (!isHexKey(c) || (w !== "turnedOff" && w !== "replaced")) return undefined;
      why[c.toLowerCase()] = w;
    }
    out.retiredWhy = why;
  }
  if (answers !== undefined) {
    if (!isTextJSON(answers) || Object.keys(answers).length > MAX_HANDOVER_ANSWERS) {
      return undefined;
    }
    const parsed: Record<string, "accepted" | "declined"> = {};
    for (const [id, a] of Object.entries(answers)) {
      if (!isHexKey(id) || (a !== "accepted" && a !== "declined")) return undefined;
      parsed[id.toLowerCase()] = a;
    }
    out.answers = parsed;
  }
  if (declinedAsks !== undefined) {
    if (!isTextJSON(declinedAsks) || Object.keys(declinedAsks).length > MAX_HANDOVER_ANSWERS) {
      return undefined;
    }
    const parsed: Record<string, number> = {};
    for (const [id, at] of Object.entries(declinedAsks)) {
      if (!isHexKey(id) || typeof at !== "number" || !Number.isFinite(at)) return undefined;
      parsed[id.toLowerCase()] = at;
    }
    out.declinedAsks = parsed;
  }
  if (removals !== undefined) {
    const parsed = parseRemovals(removals);
    if (!parsed) return undefined;
    out.removals = parsed;
  }
  if (!isTextJSON(chains) || Object.keys(chains).length !== codes.size) return undefined;
  for (const c of codes) {
    const proofs = parseProofChain(chains[c]);
    if (!proofs) return undefined;
    out.chains[c] = proofs;
  }
  return out;
}

/**
 * The answer channel's arriving side and the Admin's owed answers: proving
 * which identity a connection is, what each joiner is owed, and what an
 * arriving answer means. photo-store keeps the saved state, connections,
 * topics, timers and notifications.
 */
import type { LinkOffWhy } from "@justus/core";
import type { Drive, IdentityProof, OpenResult } from "../ports/drive-store";
import type { PeerNetwork } from "../ports/peer-network";
import {
  askLinkState,
  parseAnswer,
  parseDeviceSwarmKey,
  xwingKeyOf,
  type Answer,
  type LinkTime,
} from "./records";
import { errText, short, type P2pLog } from "../p2p-log.ts";

const DRIVE_PATH_DEVICE = "/device.json";
/** Same cap as membership/join's MAX_PEER_JSON_BYTES. */
const MAX_RECORD_BYTES = 1024 * 1024;

export type AnswerLog = P2pLog;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T | undefined> =>
  Promise.race([p, sleep(ms).then(() => undefined)]);

/** One connection as proveIdentity sees it, read fresh on every attempt. */
export type ClaimedConn = {
  /** Identity drive key the greeting claimed; unproven until `verifiedAs` names it. */
  identity: string | undefined;
  /** The connection's noise key. */
  peerKey: string | undefined;
  /** The identity drive key proven for this connection, if any. Only that key counts. */
  verifiedAs?: string;
};

/** The identity behind a connection once its claimed identity drive's
 * `/device.json` names the connection's peer key; undefined when it never does
 * within `attempts`, or `conn()` returns undefined (gone, or the app closed). */
export async function proveIdentity(
  openIdentity: (identity: string) => Promise<OpenResult<Drive>>,
  options: {
    connId: number;
    conn: () => ClaimedConn | undefined;
    ownIdentity: string;
    attempts: number;
    waitMs: number;
    log: AnswerLog;
  },
): Promise<string | undefined> {
  const { connId, conn, ownIdentity, attempts, waitMs, log } = options;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const c = conn();
    if (!c) return undefined;
    if (c.verifiedAs !== undefined && c.verifiedAs === c.identity) return c.identity;
    if (c.identity && c.peerKey && c.identity !== ownIdentity) {
      try {
        const [openError, drive] = await openIdentity(c.identity);
        if (openError) {
          log("error", { where: "verifiedIdentity", conn: connId, err: errText(openError) });
        } else {
          // `update()` first: the local copy may hold the key of the peer's last boot.
          await withTimeout(drive.update(), 2_000);
          const text = await withTimeout(
            drive.readSmall(DRIVE_PATH_DEVICE, MAX_RECORD_BYTES, { timeoutMs: 5_000 }),
            5_000,
          );
          if (text && parseDeviceSwarmKey(text) === c.peerKey) return c.identity;
        }
      } catch (thrown: unknown) {
        log("error", { where: "verifiedIdentity", conn: connId, err: errText(thrown) });
      }
    }
    await sleep(waitMs);
  }
  return undefined;
}

/** An album as answersOwed reads it (structural; photo-store passes FolderRecord). */
export type OwingAlbum = {
  role?: string;
  name: string;
  shareKey: string;
  invite?: { code: string; links?: readonly LinkTime[] };
  /** Identities with an open friend invite: never turned away by link times. */
  invited?: readonly string[];
  retiredInvites?: readonly string[];
  /** Why a retired code was retired, when known (creator only). */
  retiredWhy?: Readonly<Record<string, "turnedOff" | "replaced">>;
  answers?: Readonly<Record<string, "accepted" | "declined">>;
  /** When the ask a decline answered was made, per identity. */
  declinedAsks?: Readonly<Record<string, number>>;
  /** Friend invites open, and asks with an answer tapped, when a Remove retired their code: identity -> code. Never turned away. */
  heldAsks?: Readonly<Record<string, string>>;
  /** Discovery keys of the keys this album had before it moved, newest first. */
  movedFrom?: readonly string[];
  /** The album's keys: present only on an encrypted album. */
  albumKeys?: readonly unknown[];
  /** Encrypted album: its keyring drive key, and the identities whose keyring entry is written. */
  keySeal?: { keyring: string; sealedTo: readonly string[] };
  /** The text of the "in" note an accepted carries. */
  note?: string;
};

export type AskedCode = {
  code: string;
  requestedAt: number;
  /** The end of the link the ask was made with, read from its seal. */
  linkEnd?: number;
};

/** Every answer owed to `identity`: per creator album with an invite and an
 * answer for it, one message per code (current code first, then retired codes
 * in order). An encrypted album's accepted is owed only once its keyring holds
 * `identity`'s entry, and then carries the keyring key. Then, for each code in
 * `asked` that this album turned off and no saved answer settles, a "linkOff".
 * Albums in the order given. */
export function answersOwed(
  albums: Iterable<OwingAlbum>,
  identity: string,
  asked: readonly AskedCode[] = [],
): Answer[] {
  const owed: Answer[] = [];
  for (const album of albums) {
    if (album.role !== "creator" || !album.invite) continue;
    const answer = album.answers?.[identity];
    const askedAt = album.declinedAsks?.[identity];
    const encrypted = (album.albumKeys?.length ?? 0) > 0;
    if (answer) {
      for (const code of [album.invite.code, ...(album.retiredInvites ?? [])]) {
        if (answer === "accepted") {
          const seal = album.keySeal;
          if (encrypted && !seal?.sealedTo.includes(identity)) continue;
          owed.push({
            code,
            answer,
            shareKey: album.shareKey,
            ...(album.movedFrom?.length ? { movedFrom: [...album.movedFrom] } : {}),
            ...(encrypted && seal ? { keyring: seal.keyring } : {}),
            ...(album.note === undefined ? {} : { note: album.note }),
          });
        } else owed.push(askedAt === undefined ? { code, answer } : { code, answer, askedAt });
      }
    }
    for (const a of asked) {
      if (album.heldAsks?.[identity] === a.code) continue;
      const retired = album.retiredInvites?.includes(a.code) ?? false;
      const state =
        a.code === album.invite.code && !album.invited?.includes(identity)
          ? askLinkState(album.invite.links, { at: a.requestedAt, linkEnd: a.linkEnd })
          : "works";
      if (!retired && state === "works") continue;
      if (settles(answer, askedAt, a.requestedAt)) continue;
      const why = retired ? album.retiredWhy?.[a.code] : state === "works" ? undefined : state;
      owed.push({
        code: a.code,
        answer: "linkOff",
        askedAt: a.requestedAt,
        ...(why ? { why } : {}),
      });
    }
  }
  return owed;
}

/** What withoutYesFor reads: the person whose accepted is taken out. */
export interface WithoutYesForOptions {
  identity: string;
}

/** The album with `identity`'s accepted taken out: a blocked person is owed no yes, even one saved before the block. */
export function withoutYesFor(album: OwingAlbum, options: WithoutYesForOptions): OwingAlbum {
  const { identity } = options;
  if (album.answers?.[identity] !== "accepted") return album;
  const answers = Object.fromEntries(
    Object.entries(album.answers).filter(([id]) => id !== identity),
  );
  return { ...album, answers };
}

/** What keysSealedFor needs: the asker's device file and the album's keyring. */
export type KeySealPorts = {
  /** `identity`'s `/device.json` text, or undefined when it cannot be read now. */
  deviceText(identity: string): Promise<string | undefined>;
  /** True when the album's keyring already holds an entry for `identity`. */
  hasEntry(albumId: string, identity: string): Promise<boolean>;
  /** Writes `identity`'s keyring entry: the album's keys sealed to `xwingKey`. */
  writeEntry(
    albumId: string,
    options: { identity: string; xwingKey: string },
  ): Promise<OpenResult<void>>;
};

/** An album as keysSealedFor reads it (structural; photo-store passes FolderRecord). */
export type SealingAlbum = {
  id: string;
  role?: string;
  albumKeys?: readonly unknown[];
  answers?: Readonly<Record<string, "accepted" | "declined">>;
};

/** Options for keysSealedFor: the albums to check, the identity to seal to, and the logger. */
export type KeySealOptions = { albums: Iterable<SealingAlbum>; identity: string; log: AnswerLog };

/** A promise's result: its value, or the error it rejected with. */
type Outcome<T> = { ok: true; value: T } | { ok: false; err: unknown };

function outcomeOf<T>(run: Promise<T>): Promise<Outcome<T>> {
  return run.then(
    (value): Outcome<T> => ({ ok: true, value }),
    (err: unknown): Outcome<T> => ({ ok: false, err }),
  );
}

/** One album's inputs for sealAlbum. */
interface SealAlbumOptions {
  album: SealingAlbum;
  identity: string;
  deviceText: () => Promise<string | undefined>;
  log: AnswerLog;
}

/** Seals one album's keys to `identity` unless its keyring already holds an entry. True when sealed. */
async function sealAlbum(ports: KeySealPorts, options: SealAlbumOptions): Promise<boolean> {
  const { album, identity, deviceText, log } = options;
  const folder = short(album.id);
  if (await ports.hasEntry(album.id, identity)) return true;
  const xwingKey = xwingKeyOf(await deviceText());
  if (xwingKey === undefined) {
    log("albumKey.noXwingKey", { folder, identity: short(identity) });
    return false;
  }
  const [writeError] = await ports.writeEntry(album.id, { identity, xwingKey });
  if (writeError) {
    log("albumKey.sealFailed", { folder, err: errText(writeError) });
    return false;
  }
  return true;
}

/** The albums whose keyring now holds `identity`'s entry: each encrypted album this phone
 * created where `identity` is accepted. Writes the entry when it is missing. */
export async function keysSealedFor(
  ports: KeySealPorts,
  options: KeySealOptions,
): Promise<Set<string>> {
  const { identity, log } = options;
  // The device file is read at most once, and only when some album needs it.
  let device: Promise<string | undefined> | undefined;
  function deviceText(): Promise<string | undefined> {
    device ??= ports.deviceText(identity);
    return device;
  }
  const eligible = [...options.albums].filter(
    (album) =>
      album.role === "creator" &&
      (album.albumKeys?.length ?? 0) > 0 &&
      album.answers?.[identity] === "accepted",
  );
  const sealedIds = await Promise.all(
    eligible.map(async (album): Promise<string | undefined> => {
      const outcome = await outcomeOf(sealAlbum(ports, { album, identity, deviceText, log }));
      if (outcome.ok) return outcome.value ? album.id : undefined;
      log("error", { where: "albumKey.seal", folder: short(album.id), err: errText(outcome.err) });
      return undefined;
    }),
  );
  return new Set(sealedIds.filter((id): id is string => id !== undefined));
}

/** Same rule as join.ts answerClosesRequest; duplicated because use-case modules don't import siblings. */
function settles(
  answer: "accepted" | "declined" | undefined,
  declinedAt: number | undefined,
  requestedAt: number,
): boolean {
  return (
    answer === "accepted" ||
    (answer === "declined" && (declinedAt === undefined || requestedAt <= declinedAt))
  );
}

/** A "received" for each ask in `asked` that went through a current code of a creator
 * album and still waits on the Admin: the album's name and `ownerName`, so the asker's
 * screens show the Admin's words, never the link's. Albums and asks in the order given. */
export function receivedOwed(
  albums: Iterable<OwingAlbum>,
  identity: string,
  asked: readonly AskedCode[],
  ownerName: string,
): Answer[] {
  const owed: Answer[] = [];
  for (const album of albums) {
    if (album.role !== "creator" || !album.invite) continue;
    for (const a of asked) {
      if (a.code !== album.invite.code) continue;
      const late =
        !album.invited?.includes(identity) &&
        askLinkState(album.invite.links, { at: a.requestedAt, linkEnd: a.linkEnd }) !== "works";
      if (late) continue;
      if (settles(album.answers?.[identity], album.declinedAsks?.[identity], a.requestedAt))
        continue;
      owed.push({
        code: a.code,
        answer: "received",
        askedAt: a.requestedAt,
        albumName: album.name,
        ownerName,
      });
    }
  }
  return owed;
}

/** A "linkOff" for each code in `asked` that belongs to an album this phone deleted. */
export function deletedAlbumAnswers(
  deletedCodes: ReadonlySet<string>,
  asked: readonly AskedCode[],
): Answer[] {
  return asked
    .filter((a) => deletedCodes.has(a.code))
    .map((a) => ({
      code: a.code,
      answer: "linkOff",
      askedAt: a.requestedAt,
      why: "albumDeleted",
    }));
}

export type DeliveryPorts = {
  /** Open connections: the identity each claims and the answers already sent on it (mutated by deliverOwed). */
  connections(): Array<{ conn: number; identity: string | undefined; sent: Set<string> }>;
  provenIdentity(conn: number): Promise<string | undefined>;
  sendAnswer: PeerNetwork["sendAnswer"];
};

/** Forgets that answers for `codes` were sent on this connection, so the next
 * deliverOwed sends whatever is owed now. Call when an identity's answer changes. */
export function forgetSent(sent: Set<string>, codes: readonly string[]): void {
  for (const key of [...sent]) {
    if (codes.some((code) => key.startsWith(`${code}:`))) sent.delete(key);
  }
}

/** Sends what `owed()` returns on every connection proven to be `identity`,
 * once per answer per connection, until forgetSent clears it. `owed` is read after each proof, so an answer
 * taken back meanwhile is not sent. `retry` is true when the channel refused a send. */
export async function deliverOwed(
  ports: DeliveryPorts,
  options: { identity: string; owed: () => Answer[]; log: AnswerLog },
): Promise<{ sent: number; retry: boolean }> {
  const { identity, owed, log } = options;
  let sent = 0;
  let retry = false;
  if (owed().length === 0) return { sent, retry };
  for (const { conn, identity: claimed, sent: codes } of ports.connections()) {
    if (claimed !== identity) continue;
    if ((await ports.provenIdentity(conn)) !== identity) {
      log("answer.unverified", { conn, identity: short(identity) });
      continue;
    }
    for (const message of owed()) {
      const key = `${message.code}:${message.answer}:${message.answer === "accepted" ? "" : (message.askedAt ?? "")}`;
      if (codes.has(key)) continue;
      codes.add(key);
      if (ports.sendAnswer(conn, message) === true) {
        log("answer.sent", { conn, code: short(message.code), answer: message.answer });
        sent++;
      } else {
        codes.delete(key);
        retry = true;
      }
    }
  }
  return { sent, retry };
}

export type ArrivalPorts = {
  provenIdentity(conn: number): Promise<string | undefined>;
  verify(proof: IdentityProof): boolean;
};

/** What the ask's Admin said, read off an answer that counts. */
export type SettledAsk =
  | { kind: "declined"; code: string }
  | { kind: "linkOff"; code: string; why?: LinkOffWhy }
  | { kind: "received"; code: string; albumName: string; ownerName: string }
  | {
      kind: "accepted";
      code: string;
      shareKey: string;
      movedFrom: string[];
      keyring?: string;
      note?: string;
    };

export type AnswerArrival =
  | {
      kind: "ignored";
      reason: "version" | "malformed" | "no-waiting-ask" | "unverified" | "settled" | "stale";
    }
  | SettledAsk;

/** What an answer arriving on `conn` settles. Only the ask's owner, proven, settles it. */
export async function arrivingAnswer(
  ports: ArrivalPorts,
  options: {
    conn: number;
    value: unknown;
    refused: boolean;
    asks: () => ReadonlyArray<{ code: string; owner: string; status: string; askedAt: number }>;
  },
): Promise<AnswerArrival> {
  const { conn, value, refused, asks } = options;
  if (refused) return { kind: "ignored", reason: "version" };
  const answer = parseAnswer(value);
  if (!answer) return { kind: "ignored", reason: "malformed" };
  const waiting = (code: string) => asks().find((a) => a.code === code && a.status === "waiting");
  const ask = waiting(answer.code);
  if (!ask) return { kind: "ignored", reason: "no-waiting-ask" };
  const stale =
    answer.answer !== "accepted" && answer.askedAt !== undefined && answer.askedAt < ask.askedAt;
  if (stale) return { kind: "ignored", reason: "stale" };
  if ((await ports.provenIdentity(conn)) !== ask.owner) {
    return { kind: "ignored", reason: "unverified" };
  }
  if (!waiting(answer.code)) return { kind: "ignored", reason: "settled" };
  return settledBy(answer);
}

/** What an answer of the ask's Admin says about the ask. */
export function settledBy(answer: Answer): SettledAsk {
  if (answer.answer === "declined") return { kind: "declined", code: answer.code };
  if (answer.answer === "linkOff")
    return { kind: "linkOff", code: answer.code, ...(answer.why ? { why: answer.why } : {}) };
  if (answer.answer === "received") {
    return {
      kind: "received",
      code: answer.code,
      albumName: answer.albumName,
      ownerName: answer.ownerName,
    };
  }
  return {
    kind: "accepted",
    code: answer.code,
    shareKey: answer.shareKey,
    movedFrom: answer.movedFrom ?? [],
    ...(answer.keyring ? { keyring: answer.keyring } : {}),
    ...(answer.note === undefined ? {} : { note: answer.note }),
  };
}

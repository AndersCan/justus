/**
 * Multi-device flows over a real swarm, run in Node (`p2p-flows.e2e.test.ts`) and
 * Bare (`scripts/test-bare.ts`) so "works in Node, breaks in Bare" cannot drift.
 * Portable: no vitest or `node:*` imports, so esbuild can bundle it for Bare. A
 * runtime supplies a {@link Net} and a {@link Check}.
 */
import { inspectPhoto } from "../../../packages/core/src/photos/inspect-photo.ts";
import type { Photo } from "../../../packages/core/src/photos/types.ts";
import { readerOfDrive } from "../src/originals/read-bytes.ts";
import { createOriginalOpener } from "../src/originals/open-original.ts";
import type { MayServe, PeerNetwork } from "../src/ports/peer-network.ts";
import type { HostConvert } from "../src/originals/convert-port.ts";
import type { PhotoStore, PhotoStoreDeps } from "../src/photo-store.ts";
import type { P2pEvent } from "../src/p2p-log.ts";
import type { Drive, DriveStore } from "../src/ports/drive-store.ts";
import { PEER_PROTOCOL } from "../src/versions.ts";
import { HEIC_PHOTO } from "./heic-photo.ts";
import { photoOf } from "./originals-files.ts";
import { smallPhoto } from "./small-photo.ts";

export type PhotoChanged = Parameters<PhotoStoreDeps["onChanged"]>[0];
export type SyncStatus = Awaited<ReturnType<PhotoStore["status"]>>;

/** What a phone answered when a connection asked for a drive's core. */
export interface ServeAnswer {
  /** Whose proven identity asked; undefined without a proof. */
  identity: string | undefined;
  drive: string | undefined;
  isServed: boolean;
  /** How many events the phone had logged by then: the answer's place among `Peer.events`. */
  at: number;
}

interface RecordAnswersOptions {
  drives: Pick<DriveStore, "driveOfCore">;
  /** The phone's log, for each answer's place in it. */
  events: readonly P2pEvent[];
}

/** Keeps every answer the phone behind `network` gives on who gets which drive. Call before its store starts. */
export function recordAnswers(
  network: Pick<PeerNetwork, "start">,
  options: RecordAnswersOptions,
): ServeAnswer[] {
  const { drives, events } = options;
  const answers: ServeAnswer[] = [];
  const { start } = network;
  function recorded(rule: MayServe): MayServe {
    return (ask) => {
      const isServed = rule(ask);
      const drive = drives.driveOfCore(ask.discoveryKey);
      answers.push({ identity: ask.identity, drive, isServed, at: events.length });
      return isServed;
    };
  }
  network.start = (...args: Parameters<typeof start>) => {
    const [identity, onEvent, protocol, rule] = args;
    start(identity, onEvent, protocol, rule && recorded(rule));
  };
  return answers;
}

export type Peer = {
  name: string;
  storageDir: string;
  store: PhotoStore;
  /** The device's drive store, for writes the app itself would never make. */
  drives: DriveStore;
  /** The device's network, for messages the app itself does not send. */
  network: PeerNetwork;
  changes: PhotoChanged[];
  /** Every structured p2p event this device logged (`src/p2p-log.ts`). */
  events: P2pEvent[];
  /** Every answer this phone gave on who gets which drive. */
  answers: ServeAnswer[];
  /** Closes the connections to this identity as a lost network does: nothing is logged about serving. */
  loseConnections(identity: string): void;
  /** Puts a file where the phone's own picker stages one for an Originals album; returns its path. */
  stage(name: string, bytes: Uint8Array): string;
  /** Closes the store, keeping its storage (a device going offline). */
  stop(): Promise<void>;
  /** The album key this phone saved for a drive (read from its saved state), undefined for a plain album. */
  albumKeyOf: (driveKey: string) => Uint8Array | undefined;
};

/** A swarm connection, as far as cutting it takes. */
export interface Line {
  remotePublicKey: Uint8Array;
  rawStream: { write(bytes: Uint8Array): boolean };
}

export type Net = {
  bootstrap: unknown[];
  /** Boots a device; pass `storageDir` of a stopped peer to restart it. */
  peer(
    name: string,
    storageDir?: string,
    opts?: {
      peerProtocol?: number;
      legacy?: boolean;
      /** An app of peer protocol 6: it has no proof of identity and offers its drives to everybody. */
      isProtocol6?: boolean;
      /** Identities this device saved as friends; read on every call, so a list may grow after boot. */
      friends?: string[];
      offerReachMs?: number;
      enrolmentWaitMs?: number;
      isUnmetered?: boolean;
      isPhone?: boolean;
      /** Lets bytes through this slowly, for what shows while they come. Node only. */
      kbitPerSecond?: number;
      pictures?: boolean;
      /** The phone's own code that makes JPEGs; without it the phone converts nothing. */
      convert?: HostConvert;
      /** Told each swarm connection of this device. Node only. */
      onLine?: (line: Line) => void;
      /** Whom this phone has blocked. */
      isBlocked?: (identity: string) => boolean;
    },
  ): Promise<Peer>;
  /** Writes a file as the phone's own code does, and makes its folder. */
  writeFile(path: string, bytes: Uint8Array): void;
  destroy(): Promise<void>;
};

/** Minimal assertions: each throws on failure. */
export type Check = {
  ok(cond: unknown, what: string): void;
  /** Deep equality by JSON shape. */
  eq(actual: unknown, expected: unknown, what: string): void;
  /** Asserts a `[error, value]` result carries no error. */
  noErr(result: readonly unknown[], what: string): void;
};

export function makeCheck(): Check {
  const fail = (m: string): never => {
    throw new Error(`assertion failed: ${m}`);
  };
  return {
    ok: (cond, what) => {
      if (!cond) fail(what);
    },
    eq: (actual, expected, what) => {
      const a = JSON.stringify(actual);
      const e = JSON.stringify(expected);
      if (a !== e) fail(`${what}: expected ${e}, got ${a}`);
    },
    noErr: (result, what) => {
      if (result[0]) fail(`${what}: ${String((result[0] as Error).message ?? result[0])}`);
    },
  };
}

const NO_ANSWER = Symbol("no answer");

interface SettledByOptions {
  ms: number;
}

/** `pending` settles, or `NO_ANSWER` once `options.ms` pass. A late rejection of `pending` is handled by the race. */
function settledBy<T>(
  pending: Promise<T>,
  options: SettledByOptions,
): Promise<T | typeof NO_ANSWER> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<typeof NO_ANSWER>((resolve) => {
    timer = setTimeout(() => resolve(NO_ANSWER), Math.max(0, options.ms));
  });
  return Promise.race([pending, deadline]).finally(() => clearTimeout(timer));
}

/** Polls `probe` until `ok`. Fails at `ms` with the last value seen, and says so when a probe never answered. */
export async function eventually<T>(
  probe: () => Promise<T>,
  ok: (v: T) => boolean,
  what: string,
  ms = 20_000,
): Promise<T> {
  const end = Date.now() + ms;
  let last: { value: T } | undefined;
  for (;;) {
    // A probe that starts at the deadline still gets a second: a real-I/O answer just past it is kept.
    const answer = await settledBy(probe(), { ms: Math.max(end - Date.now(), 0) + 1_000 });
    if (answer === NO_ANSWER) {
      const seen = last ? `; last: ${JSON.stringify(last.value)}` : "";
      throw new Error(`timed out waiting for ${what}; the probe never answered${seen}`);
    }
    if (ok(answer)) return answer;
    last = { value: answer };
    if (Date.now() > end) {
      throw new Error(`timed out waiting for ${what}; last: ${JSON.stringify(answer)}`);
    }
    await new Promise((r) => setTimeout(r, 100));
  }
}

export const albumIn = async (store: PhotoStore, shareKey: string) =>
  (await store.folders()).folders.find((f) => f.shareKey === shareKey);

/** `joiner` asks to join the Admin's album `folderId` with the Admin's invite
 * code. The Admin still has to accept the ask before the joiner gets the key. */
export async function askToJoin(admin: Peer, folderId: string, joiner: Peer): Promise<void> {
  const code = (await admin.store.folders()).folders.find((f) => f.id === folderId)!.invite!.code;
  const owner = (admin.store.debugState() as { identityDrive: string }).identityDrive;
  const asked = await joiner.store.ask({ code, owner });
  if (asked[0]) throw asked[0];
}

/** Admin creates an album with one photo; joiner joins and is approved,
 * all over the real swarm. */
export async function sharedAlbum(net: Net, adminName = "Phone", joinerName = "Desktop") {
  const admin = await net.peer(adminName);
  const joiner = await net.peer(joinerName);
  const created = await admin.store.createFolder("Shared");
  if (created[0]) throw created[0];
  const { id: folderId, shareKey } = created[1].folder;
  const setA = await admin.store.setActive(folderId);
  if (setA[0]) throw setA[0];
  const added = await admin.store.addBytes("a.jpg", smallPhoto(211, 2, 3));
  if (added[0]) throw added[0];
  await askToJoin(admin, folderId, joiner);
  const { requests } = await eventually(
    () => admin.store.requests(),
    (r) => r.requests.length === 1,
    "the join request on the Admin",
  );
  const responded = await admin.store.respond(folderId, requests[0].requesterKey, true, "member");
  if (responded[0]) throw responded[0];
  const album = await eventually(
    () => albumIn(joiner.store, shareKey),
    (f) => f?.role === "member" && !f.pending,
    "the joiner's upgrade to member",
  );
  return { admin, joiner, folderId, shareKey, joinerFolderId: album!.id };
}

type Member = SyncStatus["members"][number];

interface AlbumKeyInOptions {
  driveKey: string;
  /**
   * The album (folder record `id`) being opened. Production reads only that record (`driveAlbumKey(record,
   * driveKey)`, photo-store.ts:2026-2033), so with this set the helper reads only that folder. Without it
   * the folder is the one that names `driveKey`; no named folder means no record, so no key.
   */
  folderId?: string;
}

/**
 * The album key a phone saved for the folder using `driveKey`; undefined for a plain album.
 * An older drive opens with the key its record names (`earlier` or `pastKeyIds`).
 */
export function albumKeyIn(saved: string, options: AlbumKeyInOptions): Uint8Array | undefined {
  const { driveKey, folderId } = options;
  type Saved = {
    folders?: {
      id?: string;
      shareKey?: string;
      driveKey?: string;
      pastKeys?: string[];
      earlierAdmins?: string[];
      adminChain?: string[];
      earlier?: { key: string; keyId?: string }[];
      albumKeys?: { id: string; key: string }[];
      pastKeyIds?: Record<string, string>;
    }[];
  };
  type SavedGone = {
    shareKey: string;
    albumKeys?: { id: string; key: string }[];
  };
  const parsed: Saved & { gone?: SavedGone[] } = JSON.parse(saved);
  const named = parsed.folders?.find((f) =>
    [
      f.shareKey,
      f.driveKey,
      ...(f.pastKeys ?? []),
      ...(f.earlierAdmins ?? []),
      ...(f.adminChain ?? []),
      ...(f.earlier ?? []).map((e) => e.key),
    ].includes(driveKey),
  );
  /**
   * Production `driveAlbumKey(record, driveKey)` (photo-store.ts:2026-2033) reads only the record it is
   * given, and a drive no entry of that record names opens with that record's newest key
   * (`albumKeyOf(record)`, photo-store.ts:2011-2016). So `folderId` picks that record; without it, a
   * drive no folder names has no record here and no key.
   */
  const folder = folderId !== undefined ? parsed.folders?.find((f) => f.id === folderId) : named;
  /**
   * A deleted album's drive is kept in `gone` and opens with that record's newest key
   * (`goneAlbumKey`, photo-store.ts:2009-2012, used at :5502-5568), whatever folder names it.
   */
  const goneRecord =
    folderId === undefined && named === undefined
      ? parsed.gone?.find((g) => g.shareKey === driveKey)
      : undefined;
  if (goneRecord) {
    const newest = goneRecord.albumKeys?.[0]?.key;
    return newest ? new Uint8Array(Buffer.from(newest, "hex")) : undefined;
  }
  function keyWithId(id: string | undefined) {
    return id === undefined ? undefined : folder?.albumKeys?.find((k) => k.id === id)?.key;
  }
  const earlier = folder?.earlier?.find((e) => e.key === driveKey);
  const hex = earlier
    ? keyWithId(earlier.keyId)
    : folder?.pastKeyIds?.[driveKey] !== undefined
      ? keyWithId(folder.pastKeyIds[driveKey])
      : folder?.albumKeys?.[0]?.key;
  return hex ? new Uint8Array(Buffer.from(hex, "hex")) : undefined;
}

/** Which drive's album keys `albumKeysIn` reads. */
export interface AlbumKeysInOptions {
  /** The drive whose folder's album keys are wanted. */
  driveKey: string;
}

/**
 * Every album key the phone saved for the folder using `options.driveKey`, newest first, as hex.
 * When no folder names that drive, every folder's keys: the drive may hold any of them.
 */
export function albumKeysIn(saved: string, options: AlbumKeysInOptions): string[] {
  const { driveKey } = options;
  const parsed: {
    folders?: {
      shareKey?: string;
      driveKey?: string;
      pastKeys?: string[];
      earlierAdmins?: string[];
      adminChain?: string[];
      earlier?: { key: string }[];
      albumKeys?: { key: string }[];
    }[];
  } = JSON.parse(saved);
  const folder = parsed.folders?.find((f) =>
    [
      f.shareKey,
      f.driveKey,
      ...(f.pastKeys ?? []),
      ...(f.earlierAdmins ?? []),
      ...(f.adminChain ?? []),
      ...(f.earlier ?? []).map((e) => e.key),
    ].includes(driveKey),
  );
  // A drive no record names (an old source the record does not list) may hold any of the saved keys.
  const pool = folder ? [folder] : (parsed.folders ?? []);
  return pool.flatMap((f) => (f.albumKeys ?? []).map((k) => k.key));
}

export type Scenario = {
  name: string;
  /** Set while a known limitation makes the scenario fail; both runners skip it. */
  limitation?: string;
  run(net: Net, t: Check): Promise<void>;
};

/** All bytes of an original on `peer`, fetched, inspected and streamed as the page gets them. */
async function openedOn(peer: Peer, photo: Photo): Promise<Uint8Array> {
  const { id, original: facts, member } = photo;
  if (facts === undefined) throw new Error(`${photo.name} is no original`);
  const albumKey = peer.albumKeyOf(member.key);
  const [failed, drive] = await peer.drives.open(member.key, { timeoutMs: 10_000, albumKey });
  if (failed) throw failed;
  const opener = createOriginalOpener({
    inspect: ({ path }) => inspectPhoto(readerOfDrive(drive, { path }), { size: facts.bytes }),
    waitMs: 5_000,
  });
  const ref = { folderId: photo.folderId ?? "", id, drive, path: `/photos/${id}.jpg`, facts };
  const opened = await opener.open(ref, { isWanted: () => true });
  if (opened.kind !== "open") throw new Error(`${photo.name} is ${opened.kind}`);
  const pieces: Uint8Array[] = [];
  for await (const piece of await opened.stream()) pieces.push(piece);
  return Buffer.concat(pieces);
}

export const scenarios: Scenario[] = [
  {
    name: "a photo of an Originals album reaches the other phone byte for byte",
    async run(net, t) {
      const admin = await net.peer("Phone");
      const joiner = await net.peer("Desktop");
      const [failed, made] = await admin.store.createFolder("Trip", { kind: "originals" });
      if (failed) throw failed;
      const { id: folderId, shareKey } = made.folder;
      await askToJoin(admin, folderId, joiner);
      const { requests } = await eventually(
        () => admin.store.requests(),
        (waiting) => waiting.requests.length === 1,
        "the ask on the Admin",
      );
      t.noErr(
        await admin.store.respond(folderId, requests[0]?.requesterKey ?? "", true, "member"),
        "accept",
      );
      const album = await eventually(
        () => albumIn(joiner.store, shareKey),
        (found) => found?.role === "member" && found.kind === "originals",
        "the album and its kind on the other phone",
      );
      const bytes = photoOf(500, 1);
      const path = admin.stage("beach.jpg", bytes);
      t.noErr(await admin.store.addOriginal({ path, folderId, name: "beach.jpg" }), "add");

      const [photo] = await eventually(
        () => joiner.store.list(),
        (listed) => listed.length === 1,
        "the photo on the other phone",
      );
      if (photo === undefined) throw new Error("no photo");
      t.eq(photo.original?.format, "jpeg", "the format on the other phone");
      t.ok(bytes.equals(await openedOn(joiner, photo)), "the same bytes on the other phone");

      const again = joiner.stage("same.jpg", bytes);
      const [refused, added] = await joiner.store.addOriginal({
        path: again,
        folderId: album?.id ?? "",
      });
      t.noErr([refused, added], "the same photo again");
      t.eq(added?.wasHere, true, "the album has the photo already");
    },
  },
  {
    name: "a Member's photo reaches the Admin",
    async run(net, t) {
      const { admin, joiner, joinerFolderId } = await sharedAlbum(net);
      t.noErr(
        await joiner.store.addBytes("b.jpg", new Uint8Array([9, 9, 9]), joinerFolderId),
        "add",
      );
      const seen = await eventually(
        () => admin.store.list(),
        (l) => l.some((p) => p.name === "b.jpg"),
        "the Member's photo on the Admin",
      );
      t.eq(
        seen.map((p) => p.name).sort((a, b) => a.localeCompare(b)),
        ["a.jpg", "b.jpg"],
        "Admin's photos",
      );
      // Sizes come from the real Hyperdrive entry shape, on both sides.
      t.eq(
        seen.find((p) => p.name === "b.jpg")?.size,
        3,
        "the Member's photo size as listed on the Admin",
      );
      t.ok(
        admin.changes.some((c) => c.cause === "add"),
        "Admin was pushed an add",
      );

      // The same flow must be diagnosable from logs alone (#200): a connection,
      // the identity exchange and the drive change each left an event.
      const opened = admin.events.find((e) => e.event === "conn.open");
      t.ok(typeof opened?.fields.conn === "number", "conn.open event with a conn id");
      const identity = admin.events.find(
        (e) => e.event === "identity.learned" && e.fields.new === true,
      );
      t.ok(typeof identity?.fields.conn === "number", "identity.learned names its conn");
      t.ok(
        /^[0-9a-f]{8}$/.test(String(identity?.fields.identity)),
        "identity.learned carries a short identity key",
      );
      t.ok(
        admin.events.some((e) => e.event === "drive.change" && Number(e.fields.length) > 0),
        "drive.change event with a length",
      );
      t.ok(
        admin.events.some((e) => e.event === "drive.open.ready"),
        "drive.open.ready event",
      );
      // The state dump names the live connection and its learned identity.
      const dump = admin.store.debugState() as {
        connections: { conn: number; identityKey: string | null }[];
      };
      t.ok(
        dump.connections.some((c) => c.identityKey !== null),
        "debugState lists a connection with its identity",
      );
    },
  },
  {
    name: "a photo the Admin adds after the join reaches the Member",
    async run(net, t) {
      const { admin, joiner } = await sharedAlbum(net);
      t.noErr(await admin.store.addBytes("c.jpg", new Uint8Array([7, 7])), "add");
      await eventually(
        () => joiner.store.list(),
        (l) => l.some((p) => p.name === "c.jpg"),
        "the Admin's new photo on the Member",
      );
    },
  },
  {
    name: "a removal on the Admin reaches the Member",
    async run(net, t) {
      const { admin, joiner } = await sharedAlbum(net);
      await eventually(
        () => joiner.store.list(),
        (l) => l.length === 1,
        "the Admin's photo on the Member",
      );
      const [photo] = await admin.store.list();
      // The Member reads the bytes, so they are on its phone.
      const [seenOnJoiner] = await joiner.store.list();
      const [openErr, adminDrive] = await joiner.drives.open(seenOnJoiner.member.key, {
        timeoutMs: 10_000,
        albumKey: joiner.albumKeyOf(seenOnJoiner.member.key),
      });
      if (openErr) throw openErr;
      const path = `/photos/${photo.id}.jpg`;
      // The listing can show the photo before its blob has arrived, so wait for the bytes.
      const bytes = await eventually(
        () => adminDrive.readBytes(path),
        (b) => b?.length === smallPhoto(211, 2, 3).length,
        "the Member's copy of the photo's bytes",
      );
      t.ok(bytes?.at(-1) === 3, "the Member holds the photo's bytes");
      const before = adminDrive.version();
      t.noErr(await admin.store.remove(photo.id), "remove");
      await eventually(
        () => joiner.store.list(),
        (l) => l.length === 0,
        "the removal on the Member",
      );
      const passes = () => joiner.events.filter((e) => e.event === "photos.dropped").length;
      const passesBefore = passes();
      await eventually(
        async () => passes(),
        (n) => n > passesBefore,
        "the Member's next drop pass",
      );
      await admin.stop();
      const [pastErr, past] = await joiner.drives.openAt(seenOnJoiner.member.key, before, {
        timeoutMs: 10_000,
        albumKey: joiner.albumKeyOf(seenOnJoiner.member.key),
      });
      if (pastErr) throw pastErr;
      t.ok(
        (await past.readSmall(path, 1_000, { timeoutMs: 1_500 })) === undefined,
        "the Member no longer holds the deleted photo's bytes",
      );
      // A replicated change is pushed as a refresh; the web layer reloads on
      // any cause but "presence" (handle-message.ts), so the cause is not "remove".
      t.ok(
        joiner.changes.some((c) => c.cause !== "presence"),
        "Member was pushed a refresh",
      );
    },
  },
  {
    name: "presence: each side sees the other connected, then not once it leaves",
    async run(net, t) {
      const { admin, joiner, joinerFolderId } = await sharedAlbum(net);
      t.noErr(await joiner.store.setActive(joinerFolderId), "setActive");
      const other = (s: SyncStatus, self: string) => s.members.find((m: Member) => m.key !== self);
      await eventually(
        () => admin.store.status(),
        (s) => other(s, s.driveKey)?.connected === true,
        "the Member shown connected on the Admin",
      );
      await eventually(
        () => joiner.store.status(),
        (s) => other(s, s.driveKey)?.connected === true,
        "the Admin shown connected on the Member",
      );
      await joiner.stop();
      const after = await eventually(
        () => admin.store.status(),
        (s) => other(s, s.driveKey)?.connected === false,
        "the Member shown offline on the Admin",
      );
      t.ok(typeof other(after, after.driveKey)?.lastSeenAt === "number", "lastSeenAt is a number");
    },
  },
  {
    name: "restart: a Member comes back with its album, role and photos, and keeps syncing",
    async run(net, t) {
      const { admin, joiner, shareKey } = await sharedAlbum(net);
      await eventually(
        () => joiner.store.list({ all: true }),
        (l) => l.length === 1,
        "first sync",
      );
      await joiner.stop();

      const again = await net.peer("Desktop", joiner.storageDir);
      const album = await albumIn(again.store, shareKey);
      t.eq(album?.role, "member", "role after restart");
      t.ok(!album?.pending, "not pending after restart");
      t.eq(album?.name, "Shared", "name after restart");
      t.eq(
        (await again.store.list({ all: true })).map((p) => p.name),
        ["a.jpg"],
        "photos after restart",
      );

      t.noErr(await admin.store.addBytes("d.jpg", new Uint8Array([4, 4])), "add");
      await eventually(
        () => again.store.list({ all: true }),
        (l) => l.some((p) => p.name === "d.jpg"),
        "a photo added while restarting reaches the restarted Member",
      );
    },
  },
  {
    name: "identity: a member carries the other device's identity key, the same in two albums",
    async run(net, t) {
      const { admin, joiner, folderId, joinerFolderId } = await sharedAlbum(net);
      const idOf = (p: Peer) => (p.store.debugState() as { identityDrive: string }).identityDrive;
      const other = (s: SyncStatus) => s.members.find((m: Member) => m.key !== s.driveKey);
      const self = (s: SyncStatus) => s.members.find((m: Member) => m.key === s.driveKey);

      const second = await admin.store.createFolder("Second");
      t.noErr(second, "createFolder");
      const { id: secondId, shareKey: secondKey } = second[1]!.folder;
      await askToJoin(admin, secondId, joiner);
      const joinerIdentity = joiner.store.identity();
      const { requests } = await eventually(
        () => admin.store.requests(),
        (r) => r.requests.some((q) => q.requesterIdentity === joinerIdentity),
        "the second join request on the Admin",
      );
      const request = requests.find((q) => q.requesterIdentity === joinerIdentity)!;
      t.noErr(await admin.store.respond(secondId, request.requesterKey, true, "member"), "respond");
      const upgraded = await eventually(
        () => albumIn(joiner.store, secondKey),
        (f) => f?.role === "member" && !f.pending,
        "the joiner's upgrade to member of the second album",
      );

      for (const [folder, joinerFolder] of [
        [folderId, joinerFolderId],
        [secondId, upgraded!.id],
      ]) {
        t.noErr(await admin.store.setActive(folder), "admin setActive");
        t.noErr(await joiner.store.setActive(joinerFolder), "joiner setActive");
        await eventually(
          () => admin.store.status(),
          (s) => other(s)?.identity === idOf(joiner),
          "the joiner's identity on the Admin",
        );
        await eventually(
          () => joiner.store.status(),
          (s) => other(s)?.identity === idOf(admin),
          "the Admin's identity on the joiner",
        );
        t.eq((await admin.store.status()).members.length, 2, "two members");
        t.eq(self(await admin.store.status())?.identity, idOf(admin), "Admin self identity");
        t.eq(self(await joiner.store.status())?.identity, idOf(joiner), "joiner self identity");
      }
      const adminList = (await admin.store.folders()).folders.find((f) => f.id === folderId);
      const joinerList = (await joiner.store.folders()).folders.find(
        (f) => f.id === joinerFolderId,
      );
      t.eq(
        [
          adminList?.identities?.map((i: { identity: string }) => i.identity),
          joinerList?.identities?.map((i: { identity: string }) => i.identity),
        ],
        [[idOf(joiner)], [idOf(admin)]],
        "each phone's album list names the other phone's identity",
      );
    },
  },
  {
    name: "restart: presence follows a peer whose connection key changed",
    async run(net) {
      const { admin, joiner } = await sharedAlbum(net);
      const other = (s: SyncStatus) => s.members.find((m: Member) => m.key !== s.driveKey);
      await eventually(
        () => admin.store.status(),
        (s) => other(s)?.connected === true,
        "online",
      );
      await joiner.stop();
      await eventually(
        () => admin.store.status(),
        (s) => other(s)?.connected === false,
        "offline",
      );
      await net.peer("Desktop", joiner.storageDir);
      await eventually(
        () => admin.store.status(),
        (s) => other(s)?.connected === true,
        "the restarted Member shown connected again",
      );
    },
  },
  {
    name: "restart: the Admin comes back and still serves its album",
    async run(net, t) {
      const { admin, joiner, folderId } = await sharedAlbum(net);
      await admin.stop();
      const again = await net.peer("Phone", admin.storageDir);
      t.noErr(await again.store.setActive(folderId), "setActive");
      t.noErr(await again.store.addBytes("e.jpg", new Uint8Array([5])), "add");
      await eventually(
        () => joiner.store.list({ all: true }),
        (l) => l.some((p) => p.name === "e.jpg"),
        "a photo from the restarted Admin on the Member",
      );
    },
  },
  {
    name: "restart: the Admin's album list names everyone while their phones are off",
    async run(net, t) {
      const idOf = (p: Peer) => (p.store.debugState() as { identityDrive: string }).identityDrive;
      let admin = await net.peer("Ada");
      const people = [
        { peer: await net.peer("Ben"), role: "member" as const },
        { peer: await net.peer("Vera"), role: "reader" as const },
        { peer: await net.peer("Dee"), role: "reader" as const },
      ];
      const { id, invite } = (await admin.store.createFolder("Trip"))[1]!.folder;
      const requesterKeys: Record<string, string> = {};
      for (const { peer, role } of people) {
        await peer.store.ask({ code: invite!.code, owner: idOf(admin) });
        const { requests } = await eventually(
          () => admin.store.requests(),
          (r) => r.requests.length === 1,
          `the ask from ${peer.name}`,
        );
        requesterKeys[peer.name] = requests[0].requesterKey;
        t.noErr(await admin.store.respond(id, requests[0].requesterKey, true, role), "accept");
      }
      const named = async () => {
        const album = (await admin.store.folders()).folders[0];
        return {
          members: album.members,
          named: (album.identities ?? [])
            .map((person: { identity: string }) => person.identity)
            .sort(),
        };
      };
      const idsOf = (...who: string[]) =>
        people
          .filter((p) => who.includes(p.peer.name))
          .map((p) => idOf(p.peer))
          .sort();
      await eventually(named, (n) => n.named.length === 3, "all three read while on");
      await admin.store.setActive(id); // opening it after a restart would read the identities
      for (const { peer } of people) await peer.stop();
      // One restart hides the bug: a late drive change reads the identity. Two do not.
      const restart = async () => {
        await admin.stop();
        admin = await net.peer("Ada", admin.storageDir);
      };
      await restart();
      await restart();
      t.eq(
        await eventually(
          async () => {
            const known: Array<[string, boolean]> = [];
            for (const member of (await admin.store.status()).members) {
              if (member.name !== "Ada") known.push([member.name, member.identity !== undefined]);
            }
            return known.sort();
          },
          (rows) => rows.length === 3 && rows.every(([, known]) => known),
          "every member row has an identity after two restarts, phones off",
          5000,
        ),
        [
          ["Ben", true],
          ["Dee", true],
          ["Vera", true],
        ],
        "member rows keep their identity",
      );
      t.eq(
        await eventually(
          named,
          (n) => n.named.length === 3,
          "Ben, Vera and Dee after two restarts, phones off",
        ),
        { members: 4, named: idsOf("Ben", "Vera", "Dee") },
        "everyone named",
      );
      t.noErr(await admin.store.removeMember(id, requesterKeys.Dee), "remove Dee");
      await restart();
      await restart();
      t.eq(
        await eventually(
          named,
          (n) => n.named.length === 2 && n.members === 3,
          "Ben and Vera after Dee is removed and two restarts",
        ),
        { members: 3, named: idsOf("Ben", "Vera") },
        "Dee gone, Ben and Vera named",
      );
    },
  },
  {
    name: "a declined request leaves the joiner a pending reader and clears the inbox",
    async run(net, t) {
      const admin = await net.peer("Phone");
      const joiner = await net.peer("Desktop");
      const created = await admin.store.createFolder("Private");
      t.noErr(created, "createFolder");
      const { id: folderId, shareKey } = created[1]!.folder;
      await askToJoin(admin, folderId, joiner);
      const { requests } = await eventually(
        () => admin.store.requests(),
        (r) => r.requests.length === 1,
        "the join request",
      );
      t.noErr(await admin.store.respond(folderId, requests[0].requesterKey, false), "respond");
      t.eq((await admin.store.requests()).requests, [], "inbox cleared");
      // Nothing upgrades the joiner: give replication a moment to prove it.
      await new Promise((r) => setTimeout(r, 1500));
      const album = await albumIn(joiner.store, shareKey);
      t.ok(album?.role !== "member", "declined joiner is not a member");
    },
  },
  {
    name: "ask: a stranger gets no key until the Admin accepts, then sees the photo",
    async run(net, t) {
      const { admin, joiner, folderId, shareKey, invite, adminIdentity } = await askedAlbum(net);
      // Nothing the joiner can show holds the album's key.
      const before = JSON.stringify([
        joiner.store.debugState(),
        await joiner.store.folders(),
        await joiner.store.list({ all: true }),
      ]);
      t.ok(!before.includes(shareKey), "no share key on the joiner before the accept");
      t.eq((await joiner.store.folders()).folders, [], "no album yet");
      t.eq(
        (await joiner.store.folders()).asks.map((a) => a.status),
        ["waiting"],
        "one ask",
      );
      t.eq(invite.owner, adminIdentity, "the link names the Admin's identity drive");

      const { requests } = await eventually(
        () => admin.store.requests(),
        (r) => r.requests.length === 1,
        "the ask on the Admin",
      );
      t.noErr(await admin.store.respond(folderId, requests[0].requesterKey, true), "accept");
      const album = await eventually(
        () => albumIn(joiner.store, shareKey),
        (f) => f?.role === "member" && !f.pending,
        "the joiner becomes a member",
      );
      t.eq(album?.invite?.code, invite.code, "the album remembers the code it came through");
      // The album shows a moment before the join is done with its ask.
      await eventually(
        () => joiner.store.folders(),
        (f) => f.asks.length === 0,
        "the ask is gone",
      );
      await eventually(
        () => joiner.store.list({ all: true }),
        (l) => l.some((p) => p.name === "a.jpg"),
        "the Admin's photo on the joiner",
      );
      t.ok(
        joiner.changes.some((c) => c.cause === "ask" && c.answer === "accepted"),
        "joiner was told the ask was accepted",
      );
    },
  },
  {
    name: "viewer: accepted as a Viewer, sees the Admin's photo, and a photo in their own drive never reaches the Admin",
    async run(net, t) {
      const { admin, joiner, folderId, shareKey, invite } = await askedAlbum(net);
      const { requests } = await eventually(
        () => admin.store.requests(),
        (r) => r.requests.length === 1,
        "the ask on the Admin",
      );
      t.eq(requests[0].viaInvite, true, "the ask came through the invite link");
      t.noErr(
        await admin.store.respond(folderId, requests[0].requesterKey, true, "reader"),
        "accept as a Viewer",
      );
      const album = await eventually(
        () => albumIn(joiner.store, shareKey),
        (f) => f?.role === "reader" && !f.pending && f.members === 2,
        "the joiner is a Viewer",
      );
      t.eq(album?.role, "reader", "a Viewer, not a Collaborator");
      await eventually(
        () => joiner.store.list({ all: true }),
        (l) => l.some((p) => p.name === "a.jpg"),
        "the Admin's photo on the Viewer",
      );
      const refused = await joiner.store.addBytes("v.jpg", new Uint8Array([7, 7, 7]), album!.id);
      t.ok(refused[0], "a Viewer cannot add a photo");

      const status = await eventually(
        () => admin.store.status(),
        (s) => s.members.some((m: Member) => m.viewer),
        "the Viewer on the Admin's list",
      );
      t.eq(
        status.members.map((m: Member) => Boolean(m.viewer)),
        [false, true],
        "Admin, then the Viewer",
      );
      t.eq((await admin.store.folders()).folders[0].members, 2, "the Admin counts the Viewer");
      await eventually(
        () => admin.store.status(),
        (s) => s.members.some((m: Member) => m.viewer && m.connected),
        "the Viewer connected on the Admin's phone",
      );

      // A modified app can still put a file in its own drive. Nobody reads it.
      // A Viewer's record has no drive key of its own, so the album is found by its share key.
      const own = await joiner.drives.openOwn(`ask/${invite.code}`, {
        albumKey: joiner.albumKeyOf(shareKey),
      });
      await own.put("/photos/forged.jpg", new Uint8Array([6, 6, 6]), {
        metadata: { addedAt: Date.now(), name: "forged.jpg", mime: "image/jpeg" },
      });
      await new Promise((r) => setTimeout(r, 1500));
      const seen = await admin.store.list({ all: true });
      t.eq(
        seen.map((p) => p.name),
        ["a.jpg"],
        "the Viewer's file never shows on the Admin",
      );
    },
  },
  {
    name: "viewer: made a Collaborator, adds a photo the Admin sees, without a restart",
    async run(net, t) {
      const { admin, joiner, folderId, shareKey } = await askedAlbum(net);
      const { requests } = await eventually(
        () => admin.store.requests(),
        (r) => r.requests.length === 1,
        "the ask on the Admin",
      );
      const key = requests[0].requesterKey;
      t.noErr(await admin.store.respond(folderId, key, true, "reader"), "accept as a Viewer");
      const album = await eventually(
        () => albumIn(joiner.store, shareKey),
        (f) => f?.role === "reader" && !f.pending,
        "the joiner is a Viewer",
      );
      t.noErr(await admin.store.makeMember(folderId, key), "let the Viewer add photos");
      await eventually(
        () => albumIn(joiner.store, shareKey),
        (f) => f?.role === "member",
        "the joiner's album becomes a Collaborator's",
      );
      await eventually(
        async () => joiner.store.addBytes("c.jpg", new Uint8Array([4, 4, 4]), album!.id),
        (r) => r[0] === null,
        "the Collaborator adds a photo",
      );
      await eventually(
        () => admin.store.list({ all: true }),
        (l) => l.some((p) => p.name === "c.jpg"),
        "the Admin sees the photo",
      );
      const status = await admin.store.status();
      t.ok(!status.members.some((m: Member) => m.viewer), "no Viewer left on the Admin's list");
    },
  },
  {
    name: "ask: after a No the joiner asks again, across a restart, and a yes lets them in",
    async run(net, t) {
      const { admin, joiner, folderId, invite } = await askedAlbum(net);
      const { requests } = await eventually(
        () => admin.store.requests(),
        (r) => r.requests.length === 1,
        "the ask on the Admin",
      );
      t.noErr(await admin.store.respond(folderId, requests[0].requesterKey, false), "decline");
      const declined = await eventually(
        () => joiner.store.folders(),
        (f) => f.asks[0]?.status === "declined",
        "the joiner hears no",
      );
      t.eq(declined.folders, [], "still no album");
      t.eq((await admin.store.requests()).requests, [], "the inbox is clear");

      await joiner.stop();
      const again = await net.peer("Desktop", joiner.storageDir);
      t.eq(
        (await again.store.folders()).asks.map((a) => a.status),
        ["declined"],
        "kept",
      );
      const second = await again.store.ask({ code: invite.code, owner: invite.owner });
      t.noErr(second, "ask again");
      t.eq(second[1]?.ask.status, "waiting", "asking again files a new ask");
      const [fresh] = (
        await eventually(
          () => admin.store.requests(),
          (r) => r.requests.length === 1,
          "the new ask on the Admin",
        )
      ).requests;
      await new Promise((r) => setTimeout(r, 1500));
      t.eq(
        (await again.store.folders()).asks.map((a) => a.status),
        ["waiting"],
        "the stale No did not land",
      );
      t.noErr(await admin.store.respond(folderId, fresh.requesterKey, true), "accept");
      const joined = await eventually(
        () => again.store.folders(),
        (f) => f.folders.length === 1,
        "the joiner is in",
      );
      t.ok(!joined.folders[0].pending, "not pending");
    },
  },
  {
    name: "friend: an invite after a No is a new ask and lets the friend in (#349)",
    async run(net, t) {
      const { admin, joiner, folderId } = await askedAlbum(net);
      const joinerIdentity = (joiner.store.debugState() as { identityDrive: string }).identityDrive;
      const { requests } = await eventually(
        () => admin.store.requests(),
        (r) => r.requests.length === 1,
        "the ask on the Admin",
      );
      t.noErr(await admin.store.respond(folderId, requests[0].requesterKey, false), "decline");
      await eventually(
        () => joiner.store.folders(),
        (f) => f.asks[0]?.status === "declined",
        "the joiner hears no",
      );
      t.noErr(await admin.store.offerAlbum(folderId, joinerIdentity), "offerAlbum");
      const { offers } = await eventually(
        () => joiner.store.folders(),
        (f) => f.offers.length === 1,
        "the invite on the joiner",
      );
      const taken = await joiner.store.joinOffer(offers[0].code, offers[0].owner);
      t.noErr(taken, "joinOffer");
      t.eq(taken[1]?.ask.status, "waiting", "the invite files a new ask");
      const joined = await eventually(
        () => joiner.store.folders(),
        (f) => f.folders.length === 1,
        "the joiner is in the album",
      );
      t.eq(joined.asks, [], "no ask left");
    },
  },
  {
    name: "ask: the Admin was offline, comes back, accepts, and the joiner gets the photo",
    async run(net, t) {
      const admin = await net.peer("Phone");
      const created = await admin.store.createFolder("Lisbon");
      t.noErr(created, "createFolder");
      const { id: folderId, shareKey, invite } = created[1]!.folder;
      t.noErr(await admin.store.addBytes("a.jpg", new Uint8Array([211, 2, 3]), folderId), "add");
      const adminIdentity = (admin.store.debugState() as { identityDrive: string }).identityDrive;
      await admin.stop();

      const joiner = await net.peer("Desktop");
      t.noErr(
        await joiner.store.ask({
          code: invite!.code,
          owner: adminIdentity,
        }),
        "ask while the Admin is offline",
      );
      const back = await net.peer("Phone", admin.storageDir);
      const { requests } = await eventually(
        () => back.store.requests(),
        (r) => r.requests.length === 1,
        "the ask reaches the restarted Admin",
        40_000,
      );
      t.noErr(await back.store.respond(folderId, requests[0].requesterKey, true), "accept");
      await eventually(
        () => albumIn(joiner.store, shareKey),
        (f) => f?.role === "member",
        "the joiner becomes a member",
        40_000,
      );
      await eventually(
        () => joiner.store.list({ all: true }),
        (l) => l.some((p) => p.name === "a.jpg"),
        "the photo on the joiner",
      );
    },
  },
  {
    name: "V1: peers on another version refuse each other and say who must update",
    async run(net, t) {
      // A phone from before the version channel: it greets, but sends no version.
      const behind = await net.peer("Behind", undefined, { legacy: true });
      const current = await net.peer("Current");
      const created = await behind.store.createFolder("Shared");
      if (created[0]) throw created[0];
      const { id: folderId, shareKey } = created[1].folder;
      t.noErr(await behind.store.addBytes("a.jpg", new Uint8Array([211, 2, 3]), folderId), "add");
      current.store.join(shareKey, "Shared").catch(() => {});
      const ahead = await eventually(
        () => current.store.status(),
        (st) => st.peersBehind.includes("Behind"),
        "the older peer's name on the current peer",
      );
      t.eq(ahead.peersBehind, ["Behind"], "the current peer names the older one");
      t.ok(
        current.changes.some((c) => c.cause === "version"),
        "the current peer was pushed a version change",
      );
      await behind.stop();
      const before = current.changes.length;
      await net.peer("Behind", behind.storageDir);
      await eventually(
        () => current.store.status(),
        (st) => st.peersBehind.length === 0,
        "the updated peer leaves the list",
        40_000,
      );
      const later = current.changes.slice(before);
      t.ok(
        later.some((c) => c.cause === "version"),
        "the current peer was pushed that too",
      );
    },
  },
  {
    name: "V1r: a peer one protocol behind that closes the link at once is still flagged as Someone",
    async run(net, t) {
      const behind = await net.peer("Behind", undefined, { peerProtocol: PEER_PROTOCOL - 1 });
      const current = await net.peer("Current");
      const created = await behind.store.createFolder("Shared");
      if (created[0]) throw created[0];
      const { shareKey } = created[1].folder;
      current.store.join(shareKey, "Shared").catch(() => {});
      const st = await eventually(
        () => current.store.status(),
        (s) => s.peersBehind.length > 0,
        "the older peer flagged on the current peer",
        20_000,
      );
      t.eq(st.peersBehind, ["Someone"], "it closed before its name arrived");
    },
  },
  {
    name: "V1b: a peer on a newer version is refused and flagged",
    async run(net, t) {
      const ahead = await net.peer("Ahead", undefined, { peerProtocol: PEER_PROTOCOL + 1 });
      const current = await net.peer("Current");
      const created = await ahead.store.createFolder("Shared");
      if (created[0]) throw created[0];
      t.noErr(
        await ahead.store.addBytes("a.jpg", new Uint8Array([211, 2, 3]), created[1].folder.id),
        "add",
      );
      current.store.join(created[1].folder.shareKey, "Shared").catch(() => {});
      const status = await eventually(
        () => current.store.status(),
        (st) => st.updateNeeded,
        "updateNeeded on the current peer",
      );
      t.ok(status.updateNeeded, "the current peer is told to update");
      await new Promise((r) => setTimeout(r, 3_000));
      t.eq((await current.store.list({ all: true })).length, 0, "the photo never reaches it");
    },
  },
  ...["older", "current"].map((asks) => ({
    name: `V1p: an app without a proof of identity and this one say at once who must update, the ${asks} one asks`,
    async run(net: Net, t: Check) {
      const older = await net.peer("Older", undefined, { isProtocol6: true });
      const current = await net.peer("Current");
      const [asker, admin] = asks === "older" ? [older, current] : [current, older];
      const [error, created] = await admin.store.createFolder("Lisbon");
      if (error) throw error;
      const code = created.folder.invite?.code ?? "";
      const { identityDrive: owner } = admin.store.debugState() as { identityDrive: string };
      t.noErr(await asker.store.ask({ code, owner }), "ask");
      await eventually(
        async () => current.events.some(({ event }) => event === "conn.open"),
        (isOpen) => isOpen,
        "the two phones connect",
      );
      // Far below the 30 s that a silent peer gets for its proof.
      await eventually(
        () => Promise.all([older.store.status(), current.store.status()]),
        ([old, now]) => old.updateNeeded && now.peersBehind.length > 0,
        "both phones say that the older one must update",
        5_000,
      );
    },
  })),
  {
    name: "V1c: a joiner on an older version learns its Admin must be updated by it",
    async run(net, t) {
      const { admin, joiner } = await askedAlbum(net, { peerProtocol: PEER_PROTOCOL - 1 });
      await eventually(
        () => joiner.store.folders(),
        (f) => f.asks[0]?.whoMustUpdate === "you",
        "the ask is marked: update this phone",
        20_000,
      );
      await new Promise((r) => setTimeout(r, 3_000));
      t.eq((await admin.store.requests()).requests.length, 0, "no request reached the Admin");
    },
  },
  {
    name: "friend: an Admin reaches a friend by key alone, with no shared album",
    async run(net, t) {
      const { admin, friend, folderId, friendIdentity } = await friendSetup(net, true);
      t.noErr(await admin.store.offerAlbum(folderId, friendIdentity), "offerAlbum");
      const { offers } = await eventually(
        () => friend.store.folders(),
        (f) => f.offers.length === 1,
        "the invite on the friend",
      );
      t.eq(offers[0].albumName, "Lisbon", "the invite names the album");
      t.eq(offers[0].ownerName, "Phone", "the invite names the Admin");
      const adminState = admin.store.debugState() as { folders: { invited: string[] }[] };
      t.eq(adminState.folders[0].invited, [friendIdentity], "the Admin records who was invited");
      t.ok(
        friend.changes.some((c) => c.cause === "offer"),
        "the friend was pushed an offer",
      );
      t.ok(
        !JSON.stringify(await friend.store.folders()).includes(
          (await admin.store.folders()).folders[0].shareKey,
        ),
        "the invite carries no album key",
      );
    },
  },
  {
    name: "friend: the Admin takes back an invite and it leaves the friend's phone",
    async run(net, t) {
      const { admin, friend, folderId, friendIdentity } = await friendSetup(net, true);
      t.noErr(await admin.store.offerAlbum(folderId, friendIdentity), "offerAlbum");
      const { offers } = await eventually(
        () => friend.store.folders(),
        (f) => f.offers.length === 1,
        "the invite on the friend",
      );
      const before = await admin.store.folders();
      t.eq(
        before.folders[0].invitedFriends,
        [{ identity: friendIdentity, role: "member" }],
        "the Admin lists the invited friend",
      );
      t.noErr(await admin.store.takeBackOffer(folderId, friendIdentity), "takeBackOffer");
      const after = await admin.store.folders();
      t.eq(after.folders[0].invitedFriends, undefined, "the list is empty");
      await eventually(
        () => friend.store.folders(),
        (f) => f.offers.length === 0,
        "the invite leaves the friend",
      );
      const [error] = await friend.store.joinOffer(offers[0].code, offers[0].owner);
      t.ok(error?.code === "justus.photos/offer-gone", "Join is OFFER_GONE");
      t.eq(after.folders[0].members, before.folders[0].members, "nobody joined");
    },
  },
  {
    name: "friend: a second invite for the same friend and album is turned away while one waits",
    async run(net, t) {
      const { admin, friend, folderId, friendIdentity } = await friendSetup(net, true);
      const first = admin.store.offerAlbum(folderId, friendIdentity);
      const [error] = await admin.store.offerAlbum(folderId, friendIdentity);
      t.ok(error?.code === "justus.photos/offer-pending", "OFFER_PENDING");
      t.noErr(await first, "the first invite still completes");
      await eventually(
        () => friend.store.folders(),
        (f) => f.offers.length === 1,
        "one invite on the friend",
      );
    },
  },
  {
    name: "friend: two friends asked at once both get the invite",
    async run(net, t) {
      const { admin, kari, ole, folderId } = await twoFriendSetup(net);
      const [karied, oled] = await Promise.all([
        admin.store.offerAlbum(folderId, kari.identity, "member"),
        admin.store.offerAlbum(folderId, ole.identity, "reader"),
      ]);
      t.noErr(karied, "offerAlbum for Kari");
      t.noErr(oled, "offerAlbum for Ole");
      t.ok(karied[1]?.waiting !== true, "Kari's invite did not wait");
      t.ok(oled[1]?.waiting !== true, "Ole's invite did not wait");
      for (const friend of [kari, ole]) {
        const { offers } = await eventually(
          () => friend.peer.store.folders(),
          (f) => f.offers.length === 1,
          "one invite on the friend",
        );
        t.eq(offers[0].albumName, "Lisbon", "the invite names the album");
      }
      const state = admin.store.debugState() as {
        folders: { invited: string[]; invitedRoles?: Record<string, string> }[];
      };
      t.eq(
        [...state.folders[0].invited].sort(),
        [kari.identity, ole.identity].sort(),
        "both are invited",
      );
      const roles = state.folders[0].invitedRoles ?? {};
      t.eq(roles[kari.identity], "member", "Kari keeps the role she was asked with");
      t.eq(roles[ole.identity], "reader", "Ole keeps the role he was asked with");
      t.eq(Object.keys(roles).length, 2, "no other roles");
    },
  },
  {
    name: "friend: asked at once, an away friend waits while the other gets it",
    async run(net, t) {
      const { admin, kari, ole, folderId } = await twoFriendSetup(net, { offerReachMs: 3000 });
      await ole.peer.stop();
      const [here, away] = await Promise.all([
        admin.store.offerAlbum(folderId, kari.identity),
        admin.store.offerAlbum(folderId, ole.identity),
      ]);
      if (here[0]) throw here[0];
      if (away[0]) throw away[0];
      t.eq(here[1], { ok: true }, "the online friend's invite lands");
      t.eq(away[1], { ok: true, waiting: true }, "the away friend's invite waits");
      t.eq((await admin.store.folders()).folders[0].waitingFor, [ole.identity], "waitingFor");
      const { offers } = await eventually(
        () => kari.peer.store.folders(),
        (f) => f.offers.length === 1,
        "the invite on the online friend",
      );
      t.eq(offers[0].albumName, "Lisbon", "the invite names the album");
    },
  },
  {
    name: "friend: a phone that doesn't know the Admin turns the invite down",
    async run(net, t) {
      const { admin, friend, folderId, friendIdentity } = await friendSetup(net, false);
      const [error] = await admin.store.offerAlbum(folderId, friendIdentity);
      t.ok(error?.code === "justus.photos/friend-refused", "FRIEND_REFUSED");
      t.eq((await friend.store.folders()).offers, [], "the friend holds nothing");
    },
  },
  {
    name: "friend: an invite to a phone that is off waits and arrives when it is back",
    async run(net, t) {
      const friends: string[] = [];
      const admin = await net.peer("Phone", undefined, { offerReachMs: 3000 });
      const away = await net.peer("Kari", undefined, { friends });
      const idOf = (p: Peer) => (p.store.debugState() as { identityDrive: string }).identityDrive;
      const friendIdentity = idOf(away);
      friends.push(idOf(admin));
      await away.stop();
      const created = await admin.store.createFolder("Lisbon");
      if (created[0]) throw created[0];
      const folderId = created[1].folder.id;
      const [error, result] = await admin.store.offerAlbum(folderId, friendIdentity);
      if (error) throw error;
      t.eq(result, { ok: true, waiting: true }, "the invite waits");
      t.eq((await admin.store.folders()).folders[0].waitingFor, [friendIdentity], "waitingFor");
      const waiting = admin.store.debugState() as {
        folders: { invited: string[]; offerOwed: Record<string, number> }[];
      };
      t.eq(waiting.folders[0].invited, [], "not invited yet");
      t.eq(Object.keys(waiting.folders[0].offerOwed), [friendIdentity], "owed");
      const back = await net.peer("Kari", away.storageDir, { friends });
      const { offers } = await eventually(
        () => back.store.folders(),
        (f) => f.offers.length === 1,
        "the invite on the returned friend",
        60_000,
      );
      t.eq(offers[0].albumName, "Lisbon", "the invite names the album");
      await eventually(
        async () => (await admin.store.folders()).folders[0].waitingFor,
        (w) => w === undefined,
        "the waiting line to go away",
      );
      const done = admin.store.debugState() as {
        folders: { invited: string[]; offerOwed: Record<string, number> }[];
      };
      t.eq(done.folders[0].invited, [friendIdentity], "invited once it arrived");
      t.eq(done.folders[0].offerOwed, {}, "nothing owed");
      t.noErr(await back.store.joinOffer(offers[0].code, offers[0].owner), "joinOffer");
      await eventually(
        () => back.store.folders(),
        (f) => f.folders.length === 1 && !f.folders[0].pending,
        "the friend is in the album",
      );
    },
  },
  {
    name: "friend: Ben declines an invite and Ada's album lists him as declined",
    async run(net, t) {
      const { admin, friend, folderId, friendIdentity } = await friendSetup(net, true);
      t.noErr(await admin.store.offerAlbum(folderId, friendIdentity), "offerAlbum");
      const held = await eventually(
        () => friend.store.folders(),
        (f) => f.offers.length === 1,
        "the invite on the friend",
      );
      const { code, owner } = held.offers[0];
      t.noErr(await friend.store.declineOffer(code, owner), "declineOffer");
      t.eq((await friend.store.folders()).offers, [], "the row goes at once");
      const declined = await eventually(
        () => admin.store.folders(),
        (f) => f.folders[0].declinedFriends?.length === 1,
        "the declined friend on the Admin",
      );
      t.eq(declined.folders[0].declinedFriends, [friendIdentity], "listed as declined");
      t.eq(declined.folders[0].invitedFriends, undefined, "no longer invited");
      t.noErr(await admin.store.clearDeclinedFriend(folderId, friendIdentity), "clear");
      t.eq((await admin.store.folders()).folders[0].declinedFriends, undefined, "cleared");
      // Only the Admin's answer lets this invite show: it emptied the friend's record.
      t.noErr(await admin.store.offerAlbum(folderId, friendIdentity), "invited again");
      await eventually(
        () => friend.store.folders(),
        (f) => f.offers.length === 1,
        "the invite back on the friend",
      );
    },
  },
  {
    name: "friend: a re-sent invite after a No does not bring the row back and lists the No",
    async run(net, t) {
      const friends: string[] = [];
      const admin = await net.peer("Phone", undefined, { offerReachMs: 3000 });
      const friend = await net.peer("Kari", undefined, { friends });
      const idOf = (p: Peer) => (p.store.debugState() as { identityDrive: string }).identityDrive;
      const friendIdentity = idOf(friend);
      friends.push(idOf(admin));
      const created = await admin.store.createFolder("Lisbon");
      if (created[0]) throw created[0];
      const folderId = created[1].folder.id;
      t.noErr(await admin.store.offerAlbum(folderId, friendIdentity), "offerAlbum");
      const held = await eventually(
        () => friend.store.folders(),
        (f) => f.offers.length === 1,
        "the invite on the friend",
      );
      // The Admin's phone is off when the friend says no, so it never hears it.
      await admin.stop();
      t.noErr(
        await friend.store.declineOffer(held.offers[0].code, held.offers[0].owner),
        "decline",
      );
      await friend.stop();
      const back = await net.peer("Phone", admin.storageDir, { offerReachMs: 3000 });
      // The friend is off, so the Admin's invite waits and is re-sent when the friend is back.
      const [error, result] = await back.store.offerAlbum(folderId, friendIdentity);
      if (error) throw error;
      t.eq(result, { ok: true, waiting: true }, "the invite waits");
      const kari = await net.peer("Kari", friend.storageDir, { friends });
      const declined = await eventually(
        () => back.store.folders(),
        (f) => f.folders[0].declinedFriends?.length === 1,
        "the No on the Admin after the re-send",
        45_000,
      );
      t.eq(declined.folders[0].declinedFriends, [friendIdentity], "listed as declined");
      t.eq(declined.folders[0].waitingFor, undefined, "nothing waits");
      t.eq(declined.folders[0].invitedFriends, undefined, "nobody is invited");
      t.eq((await kari.store.folders()).offers, [], "the row did not come back");
    },
  },
  {
    name: "friend: a second friend's invite names who is already in",
    async run(net, t) {
      const { admin, kari, ole, folderId } = await twoFriendSetup(net);
      t.noErr(await admin.store.offerAlbum(folderId, kari.identity), "offerAlbum Kari");
      const first = await eventually(
        () => kari.peer.store.folders(),
        (f) => f.offers.length === 1,
        "the invite on Kari",
      );
      t.eq(first.offers[0].others, undefined, "nobody else is in yet");
      t.noErr(
        await kari.peer.store.joinOffer(first.offers[0].code, first.offers[0].owner),
        "joinOffer",
      );
      await eventually(
        () => kari.peer.store.folders(),
        (f) => f.folders.length === 1 && !f.folders[0].pending,
        "Kari is in the album",
      );
      t.noErr(await admin.store.offerAlbum(folderId, ole.identity), "offerAlbum Ole");
      const { offers } = await eventually(
        () => ole.peer.store.folders(),
        (f) => f.offers[0]?.others !== undefined,
        "the invite on Ole names who is in",
      );
      t.eq(offers[0].others?.count, 1, "one person besides the Admin");
      t.eq(offers[0].others?.people[0]?.name, "Kari", "Kari is named");
      await ole.peer.stop();
      const again = await net.peer("Ole", ole.peer.storageDir);
      t.eq((await again.store.folders()).offers, offers, "the names survive a restart");
    },
  },
  {
    name: "friend: the friend taps Join and is in the album, no Accept on the Admin",
    async run(net, t) {
      const { admin, friend, folderId, friendIdentity } = await friendSetup(net, true);
      t.noErr(await admin.store.setActive(folderId), "setActive");
      const added = await admin.store.addBytes("a.jpg", new Uint8Array([1, 2, 3, 4]), folderId);
      if (added[0]) throw added[0];
      t.noErr(await admin.store.offerAlbum(folderId, friendIdentity), "offerAlbum");
      const { offers } = await eventually(
        () => friend.store.folders(),
        (f) => f.offers.length === 1,
        "the invite on the friend",
      );
      t.noErr(await friend.store.joinOffer(offers[0].code, offers[0].owner), "joinOffer");
      let sawRequest = false;
      await eventually(
        async () => {
          if ((await admin.store.requests()).requests.length) sawRequest = true;
          return friend.store.folders();
        },
        (f) => f.folders.length === 1 && !f.folders[0].pending,
        "the friend is in the album",
      );
      t.ok(!sawRequest, "the Admin never saw a request to accept");
      t.eq((await admin.store.requests()).requests, [], "no request is left");
      await eventually(
        () => friend.store.list({ all: true }),
        (l) => l.length === 1,
        "the friend gets the photo",
      );
      // The invite is dropped just after the join finishes, so it may still show for a moment.
      const after = await eventually(
        () => friend.store.folders(),
        (f) => f.offers.length === 0,
        "the invite is gone",
      );
      t.eq(after.asks, [], "no ask is left");
    },
  },
  {
    name: "friend: a friend added as a Viewer joins as a Viewer",
    async run(net, t) {
      const { admin, friend, folderId, friendIdentity } = await friendSetup(net, true);
      t.noErr(await admin.store.offerAlbum(folderId, friendIdentity, "reader"), "offerAlbum");
      const { offers } = await eventually(
        () => friend.store.folders(),
        (f) => f.offers.length === 1,
        "the invite on the friend",
      );
      t.noErr(await friend.store.joinOffer(offers[0].code, offers[0].owner), "joinOffer");
      const joined = await eventually(
        async () => (await friend.store.folders()).folders[0],
        (f) => f?.role === "reader" && !f.pending,
        "the friend is a Viewer",
      );
      t.eq(joined.role, "reader", "a Viewer, not a Collaborator");
      const state = admin.store.debugState() as { folders: { invitedRoles: object }[] };
      t.eq(state.folders[0].invitedRoles, {}, "the saved role is used up");
    },
  },
  {
    name: "friend: a Join tapped while the Admin is off is finished when the Admin is back",
    async run(net, t) {
      const { admin, friend, folderId, friendIdentity } = await friendSetup(net, true);
      t.noErr(await admin.store.offerAlbum(folderId, friendIdentity), "offerAlbum");
      const { offers } = await eventually(
        () => friend.store.folders(),
        (f) => f.offers.length === 1,
        "the invite on the friend",
      );
      await admin.stop();
      t.noErr(await friend.store.joinOffer(offers[0].code, offers[0].owner), "joinOffer");
      await net.peer("Phone", admin.storageDir);
      await eventually(
        () => friend.store.folders(),
        (f) => f.folders.length === 1 && !f.folders[0].pending,
        "the friend is in the album",
      );
    },
  },
  {
    name: "friend: turning off links takes back open friend invites",
    async run(net, t) {
      const { admin, friend, folderId, friendIdentity } = await friendSetup(net, true);
      t.noErr(await admin.store.offerAlbum(folderId, friendIdentity), "offerAlbum");
      const { offers } = await eventually(
        () => friend.store.folders(),
        (f) => f.offers.length === 1,
        "the invite on the friend",
      );
      t.noErr(await admin.store.turnOffInvite(folderId), "turnOffInvite");
      await eventually(
        () => friend.store.folders(),
        (f) => f.offers.length === 0,
        "the invite is taken back",
      );
      const [error] = await friend.store.joinOffer(offers[0].code, offers[0].owner);
      t.ok(error?.code === "justus.photos/offer-gone", "OFFER_GONE");
    },
  },
  {
    name: "delete: the Admin deletes an album and it leaves the Member's phone, photos and all",
    async run(net, t) {
      const { admin, joiner, folderId, shareKey, joinerFolderId } = await sharedAlbum(net);
      t.noErr(
        await joiner.store.addBytes("b.jpg", new Uint8Array([9, 9, 9]), joinerFolderId),
        "joiner adds a photo",
      );
      await eventually(
        () => admin.store.list({ all: true }),
        (photos) => photos.length === 2,
        "the Member's photo on the Admin",
      );
      t.noErr(await admin.store.deleteAlbum(folderId), "deleteAlbum");
      const after = await eventually(
        () => joiner.store.folders(),
        (f) => f.deleted.length === 1,
        "the delete notice on the Member",
      );
      t.ok(!after.folders.some((f) => f.shareKey === shareKey), "album gone from the Member");
      t.eq(
        after.deleted.map((d) => ({ name: d.name, adminName: d.adminName })),
        [{ name: "Shared", adminName: "Phone" }],
        "the notice",
      );
      t.eq(await joiner.store.list({ all: true }), [], "the Member has no photos");
      const adminAlbums = await admin.store.folders();
      t.ok(
        ![...adminAlbums.folders, ...adminAlbums.archived].some((f) => f.shareKey === shareKey),
        "album gone from the Admin",
      );
      t.eq(adminAlbums.deleted, [], "the Admin has no notice");
      t.eq(await admin.store.list({ all: true }), [], "the Admin has no photos");
    },
  },
  {
    name: "delete: a Member who was offline loses the album when it comes back",
    async run(net, t) {
      const { admin, joiner, folderId, shareKey } = await sharedAlbum(net);
      await eventually(
        () => joiner.store.list({ all: true }),
        (photos) => photos.length === 1,
        "the first sync",
      );
      await joiner.stop();
      t.noErr(await admin.store.deleteAlbum(folderId), "deleteAlbum");
      const back = await net.peer("Desktop", joiner.storageDir);
      const after = await eventually(
        () => back.store.folders(),
        (f) => f.deleted.length === 1,
        "the delete notice after coming back",
      );
      t.ok(!after.folders.some((f) => f.shareKey === shareKey), "album gone after coming back");
      t.eq(await back.store.list({ all: true }), [], "no photos after coming back");
      await back.stop();
      const again = await net.peer("Desktop", joiner.storageDir);
      const restarted = await again.store.folders();
      t.eq(restarted.folders, [], "still gone after a restart");
      t.eq(restarted.deleted.length, 1, "the notice survives a restart");
      t.noErr(await again.store.dismissAlbumNotice(restarted.deleted[0].id), "dismiss");
      t.eq((await again.store.folders()).deleted, [], "the notice is dismissed");
    },
  },
  {
    name: "delete: a Member who was away hears it from another Member when the Admin's phone is gone",
    async run(net, t) {
      const { admin, joiner, folderId, shareKey } = await sharedAlbum(net);
      const tablet = await net.peer("Tablet");
      await askToJoin(admin, folderId, tablet);
      const { requests } = await eventually(
        () => admin.store.requests(),
        (r) => r.requests.length === 1,
        "the Tablet's join request on the Admin",
      );
      t.noErr(
        await admin.store.respond(folderId, requests[0].requesterKey, true, "member"),
        "accept",
      );
      // The Tablet must hold the album as a Member (and its key) before the Admin's phone goes away.
      await eventually(
        () => albumIn(tablet.store, shareKey),
        (f) => f?.role === "member" && !f.pending,
        "the Tablet's upgrade to member",
      );
      for (const [who, peer] of [
        ["Desktop", joiner],
        ["Tablet", tablet],
      ] as const) {
        await eventually(
          () => peer.store.list({ all: true }),
          (photos) => photos.length === 1,
          `the photo on ${who}`,
        );
      }
      await tablet.stop();
      t.noErr(await admin.store.deleteAlbum(folderId), "deleteAlbum");
      await eventually(
        () => joiner.store.folders(),
        (f) => f.deleted.length === 1,
        "the delete notice on Desktop",
      );
      await admin.stop();
      // Restarting drops every live topic: only the kept delete note can serve the Tablet.
      await joiner.stop();
      await net.peer("Desktop", joiner.storageDir);
      const back = await net.peer("Tablet", tablet.storageDir);
      const after = await eventually(
        () => back.store.folders(),
        (f) => f.deleted.length === 1,
        "the delete notice on the Tablet from Desktop",
        30_000,
      );
      t.eq(
        after.deleted.map((d) => ({ name: d.name, adminName: d.adminName })),
        [{ name: "Shared", adminName: "Phone" }],
        "the notice",
      );
      t.ok(!after.folders.some((f) => f.shareKey === shareKey), "album gone from the Tablet");
      t.eq(await back.store.list({ all: true }), [], "the Tablet has no photos");
    },
  },
  {
    name: "delete: only the Admin can delete, and an archived album is restored first",
    async run(net, t) {
      const { admin, joiner, folderId, joinerFolderId } = await sharedAlbum(net);
      const [notAdmin] = await joiner.store.deleteAlbum(joinerFolderId);
      t.ok(notAdmin?.code === "justus.photos/not-creator", "NOT_CREATOR");
      t.noErr(await admin.store.archiveAlbum(folderId), "archiveAlbum");
      const [archived] = await admin.store.deleteAlbum(folderId);
      t.ok(archived?.code === "justus.photos/album-archived", "ALBUM_ARCHIVED");
    },
  },
  {
    name: "leave: a Viewer leaves and drops off the Admin's people list",
    async run(net, t) {
      const { admin, joiner, folderId, shareKey } = await askedAlbum(net);
      const { requests } = await eventually(
        () => admin.store.requests(),
        (r) => r.requests.length === 1,
        "the ask on the Admin",
      );
      const key = requests[0].requesterKey;
      t.noErr(await admin.store.respond(folderId, key, true, "reader"), "accept as a Viewer");
      const album = await eventually(
        () => albumIn(joiner.store, shareKey),
        (f) => f?.role === "reader" && !f.pending,
        "the joiner is a Viewer",
      );
      await eventually(
        () => admin.store.status(),
        (s) => s.members.some((m: Member) => m.viewer),
        "the Viewer on the Admin's list",
      );
      t.noErr(await joiner.store.leaveAlbum(album!.id), "leaveAlbum");
      await eventually(
        () => admin.store.status(),
        (s) => !s.members.some((m: Member) => m.viewer),
        "the Viewer off the Admin's list",
      );
      await eventually(
        () => admin.store.folders(),
        (f) => f.folders.find((x) => x.id === folderId)?.whoLeft?.length === 1,
        "the Admin's album names the Viewer who left",
      );
      await eventually(
        async () => (joiner.store.debugState() as { gone: unknown[] }).gone,
        (gone) => gone.length === 0,
        "the Viewer's phone has nothing left to wait for",
      );
    },
  },
  {
    name: "leave: a Member leaves, drops off the Admin's people list, and needs a new ask to come back",
    async run(net, t) {
      const { admin, joiner, folderId, shareKey, joinerFolderId } = await sharedAlbum(net);
      const joinerDrive = (await albumIn(joiner.store, shareKey))!.driveKey;
      t.noErr(
        await joiner.store.addBytes("b.jpg", new Uint8Array([9, 9, 9]), joinerFolderId),
        "joiner adds a photo",
      );
      await eventually(
        () => admin.store.list({ all: true }),
        (photos) => photos.length === 2,
        "the Member's photo on the Admin",
      );
      const purged: string[] = [];
      const released: string[] = [];
      const purge = joiner.drives.purge.bind(joiner.drives);
      const release = joiner.drives.release.bind(joiner.drives);
      joiner.drives.purge = (key) => (purged.push(key), purge(key));
      joiner.drives.release = (drive) => (released.push(drive.key), release(drive));
      t.noErr(await joiner.store.leaveAlbum(joinerFolderId), "leaveAlbum");
      const after = await joiner.store.folders();
      t.eq(
        [after.folders.length, after.archived.length, after.deleted.length],
        [0, 0, 0],
        "the album is gone from the Member",
      );
      await eventually(
        () => admin.store.status(),
        (st: SyncStatus) => !st.members.some((m: Member) => m.key === joinerDrive),
        "the Member off the Admin's people list",
      );
      const leftLine = await eventually(
        () => admin.store.folders(),
        (f) => f.folders.find((x) => x.id === folderId)?.whoLeft !== undefined,
        "the Admin's album names who left",
      );
      t.eq(leftLine.folders.find((x) => x.id === folderId)?.whoLeft?.length, 1, "one name left");
      t.eq((await joiner.store.folders()).folders.length, 0, "the leaver has no line");
      t.noErr(await admin.store.dismissWhoLeft(folderId), "dismissWhoLeft");
      t.eq(
        (await admin.store.folders()).folders.find((x) => x.id === folderId)?.whoLeft,
        undefined,
        "the line is gone after Dismiss",
      );
      await eventually(
        () => admin.store.list({ all: true }),
        (photos) => photos.length === 1,
        "the Member's photo off the Admin",
      );
      await eventually(
        async () => ((await joiner.store.debugState()) as { gone: unknown[] }).gone,
        (gone) => gone.length === 0,
        "the Member forgets the album",
      );
      t.eq(purged.length, 1, "the album's drive is purged on the Member");
      t.ok(purged[0] !== joinerDrive, "the purged drive is not the Member's own");
      t.ok(released.includes(joinerDrive), "the Member's own drive is released");
      const [cannot] = await admin.store.leaveAlbum(folderId);
      t.ok(cannot?.code === "justus.photos/admin-cannot-leave", "ADMIN_CANNOT_LEAVE");
    },
  },
  {
    name: "leave: a Member who left asks again through the same invite link, and the Admin can accept",
    async run(net, t) {
      const { admin, joiner, folderId, shareKey, invite, adminIdentity } = await askedAlbum(net);
      const first = await eventually(
        () => admin.store.requests(),
        (r) => r.requests.length === 1,
        "the ask on the Admin",
      );
      t.noErr(await admin.store.respond(folderId, first.requests[0].requesterKey, true), "accept");
      const album = await eventually(
        () => albumIn(joiner.store, shareKey),
        (f) => f?.role === "member" && !f.pending,
        "the joiner is a Member",
      );
      const answers = () =>
        (admin.store.debugState() as { folders: { answers?: Record<string, string> }[] }).folders[0]
          .answers ?? {};
      await eventually(
        async () => Object.values(answers()),
        (v) => v.length === 1 && v[0] === "accepted",
        "the Admin records the answer",
      );
      t.noErr(await joiner.store.leaveAlbum(album!.id), "leaveAlbum");
      await eventually(
        async () => Object.keys(answers()).length,
        (n) => n === 0,
        "the Admin takes back the answer",
      );
      const now = (await admin.store.folders()).folders.find((x) => x.id === folderId)!;
      t.eq(now.shareKey, shareKey, "the album stays where it was");
      t.eq(now.invite?.code, invite.code, "the invite link stays good");
      t.noErr(
        await joiner.store.ask({ code: invite.code, owner: adminIdentity }),
        "the same link is used again",
      );
      const again = await eventually(
        () => admin.store.requests(),
        (r) => r.requests.length === 1,
        "a fresh ask on the Admin",
      );
      t.eq(again.requests[0].viaInvite, true, "the fresh ask came through the link");
      t.noErr(
        await admin.store.respond(folderId, again.requests[0].requesterKey, true),
        "accept again",
      );
      await eventually(
        () => albumIn(joiner.store, shareKey),
        (f) => f?.role === "member" && !f.pending,
        "the joiner is a Member again",
      );
      await eventually(
        () => joiner.store.list({ all: true }),
        (p) => p.length === 1,
        "the album's photo on the joiner",
      );
    },
  },
  {
    name: "leave: a Member who leaves while the Admin's phone is off is dropped when it comes back",
    async run(net, t) {
      const { admin, joiner, folderId, shareKey, joinerFolderId } = await sharedAlbum(net);
      const joinerDrive = (await albumIn(joiner.store, shareKey))!.driveKey;
      await eventually(
        () => joiner.store.list({ all: true }),
        (photos) => photos.length === 1,
        "the first sync",
      );
      const adminDir = admin.storageDir;
      await admin.stop();
      t.noErr(await joiner.store.leaveAlbum(joinerFolderId), "leaveAlbum");
      const waiting = (await joiner.store.debugState()) as { gone: Array<{ kind: string }> };
      t.eq(
        waiting.gone.map((g) => g.kind),
        ["waitingForAdminToSeeYouLeft"],
        "the Member waits for the Admin",
      );
      await joiner.stop();
      const joinerBack = await net.peer("Desktop", joiner.storageDir);
      const stillWaiting = (await joinerBack.store.debugState()) as {
        gone: Array<{ kind: string }>;
      };
      t.eq(
        stillWaiting.gone.map((g) => g.kind),
        ["waitingForAdminToSeeYouLeft"],
        "the waiting survives a restart",
      );
      const adminBack = await net.peer("Phone", adminDir);
      await eventually(
        () => adminBack.store.status(),
        (st: SyncStatus) => !st.members.some((m: Member) => m.key === joinerDrive),
        "the Member dropped once the Admin is back",
      );
      await eventually(
        async () => ((await joinerBack.store.debugState()) as { gone: unknown[] }).gone,
        (gone) => gone.length === 0,
        "the Member forgets the album",
      );
      const whoLeftOf = async (p: typeof adminBack) =>
        (await p.store.folders()).folders.find((f) => f.id === folderId)?.whoLeft;
      t.eq(await whoLeftOf(adminBack), ["Desktop"], "the Admin's phone names who left");
      await adminBack.stop();
      const adminAgain = await net.peer("Phone", adminDir);
      t.eq(await whoLeftOf(adminAgain), ["Desktop"], "who left survives a restart");
      t.noErr(await adminAgain.store.dismissWhoLeft(folderId), "dismissWhoLeft");
      await adminAgain.stop();
      const adminThird = await net.peer("Phone", adminDir);
      t.eq(await whoLeftOf(adminThird), undefined, "a dismissed line stays gone after a restart");
    },
  },
  {
    name: "remove: a Viewer is removed, and the rest go on in the same album",
    async run(net, t) {
      const admin = await net.peer("Phone");
      const nils = await net.peer("Nils");
      const vera = await net.peer("Vera");
      const ben = await net.peer("Ben");
      const created = await admin.store.createFolder("Trip");
      if (created[0]) throw created[0];
      const { id: folderId, shareKey, invite } = created[1].folder;
      const adminIdentity = (admin.store.debugState() as { identityDrive: string }).identityDrive;
      const keys: Record<string, string> = {};
      for (const [who, role] of [
        [nils, "member"],
        [vera, "reader"],
        [ben, "reader"],
      ] as const) {
        t.noErr(
          await who.store.ask({
            code: invite!.code,
            owner: adminIdentity,
          }),
          `${who.name} asks`,
        );
        const { requests } = await eventually(
          () => admin.store.requests(),
          (r) => r.requests.length === 1,
          `${who.name}'s ask on the Admin`,
        );
        keys[who.name] = requests[0].requesterKey;
        t.noErr(
          await admin.store.respond(folderId, keys[who.name], true, role),
          `accept ${who.name}`,
        );
        await eventually(
          () => albumIn(who.store, shareKey),
          (f) => f?.role === role && !f.pending,
          `${who.name} joined`,
        );
      }
      const photosOf = async (p: Peer, id: string) =>
        (await p.store.list({ all: true })).filter((x) => x.folderId === id);
      const idIn = async (p: Peer) => (await albumIn(p.store, shareKey))!.id;
      const nilsId = await idIn(nils);
      const veraId = await idIn(vera);
      const benId = await idIn(ben);
      t.noErr(await nils.store.addBytes("old.jpg", new Uint8Array([7, 7, 7]), nilsId), "old photo");
      await eventually(
        () => photosOf(admin, folderId),
        (l) => l.some((p) => p.name === "old.jpg"),
        "the old photo on the Admin",
      );
      await eventually(
        () => photosOf(ben, benId),
        (l) => l.some((p) => p.name === "old.jpg"),
        "the old photo on Ben's phone",
      );

      t.noErr(await admin.store.removeMember(folderId, keys.Ben), "remove Ben");
      const after = (await admin.store.folders()).folders.find((f) => f.id === folderId)!;
      t.eq(after.shareKey, shareKey, "the album stays where it was");
      t.eq(after.invite?.code, invite!.code, "the invite link stays good");

      t.noErr(
        await admin.store.addBytes("from-admin.jpg", new Uint8Array([1, 1, 1]), folderId),
        "admin adds",
      );
      t.noErr(
        await nils.store.addBytes("from-nils.jpg", new Uint8Array([2, 2, 2]), nilsId),
        "Nils adds",
      );
      const names = async (p: Peer, id: string) =>
        (await photosOf(p, id)).map((x) => x.name).sort((a, b) => a.localeCompare(b));
      const all = ["from-admin.jpg", "from-nils.jpg", "old.jpg"];
      await eventually(
        () => names(vera, veraId),
        (n) => JSON.stringify(n) === JSON.stringify(all),
        "Vera sees everything once",
        60_000,
      );
      await eventually(
        () => names(admin, folderId),
        (n) => JSON.stringify(n) === JSON.stringify(all),
        "the Admin sees everything once",
        60_000,
      );
      await eventually(
        () => names(nils, nilsId),
        (n) => JSON.stringify(n) === JSON.stringify(all),
        "Nils sees everything once",
        60_000,
      );

      await new Promise((r) => setTimeout(r, 5_000));
      const seenByBen = await names(ben, benId);
      t.ok(
        !seenByBen.includes("from-admin.jpg") && !seenByBen.includes("from-nils.jpg"),
        "Ben sees nothing added after Remove",
      );
      const benAlbum = await eventually(
        () => albumIn(ben.store, shareKey),
        (f) => f?.notice?.kind === "removed" && f.role === "reader",
        "Ben hears he was removed",
        60_000,
      );
      t.ok(benAlbum?.id === benId, "Ben's removed album is the one he had");
      t.ok(!(await names(ben, benId)).includes("old.jpg"), "Ben lists no photo he never opened");

      const old = (await photosOf(nils, nilsId)).find((p) => p.name === "old.jpg")!;
      t.noErr(await nils.store.remove(old.id, nilsId), "Nils deletes the old photo");
      await eventually(
        () => names(nils, nilsId),
        (n) => !n.includes("old.jpg"),
        "the old photo is gone for Nils",
      );
    },
  },
  {
    name: "remove: a Collaborator removed while away hears it when back",
    async run(net, t) {
      const admin = await net.peer("Phone");
      const vera = await net.peer("Vera");
      const nils = await net.peer("Nils");
      const created = await admin.store.createFolder("Trip");
      if (created[0]) throw created[0];
      const { id: folderId, shareKey, invite } = created[1].folder;
      const adminIdentity = (admin.store.debugState() as { identityDrive: string }).identityDrive;
      const keys: Record<string, string> = {};
      for (const [who, role] of [
        [vera, "reader"],
        [nils, "member"],
      ] as const) {
        t.noErr(
          await who.store.ask({
            code: invite!.code,
            owner: adminIdentity,
          }),
          `${who.name} asks`,
        );
        const { requests } = await eventually(
          () => admin.store.requests(),
          (r) => r.requests.length === 1,
          `${who.name}'s ask on the Admin`,
        );
        keys[who.name] = requests[0].requesterKey;
        t.noErr(
          await admin.store.respond(folderId, keys[who.name], true, role),
          `accept ${who.name}`,
        );
        await eventually(
          () => albumIn(who.store, shareKey),
          (f) => f?.role === role && !f.pending,
          `${who.name} joined`,
        );
      }
      const nilsId = (await albumIn(nils.store, shareKey))!.id;
      t.noErr(
        await nils.store.addBytes("nils-old.jpg", new Uint8Array([4, 4, 4]), nilsId),
        "Nils adds",
      );
      await eventually(
        async () =>
          (await admin.store.list({ all: true })).filter(
            (x) => x.folderId === folderId && x.name === "nils-old.jpg",
          ),
        (l) => l.length > 0,
        "Nils's photo on the Admin",
      );
      await nils.stop();
      t.noErr(await admin.store.removeMember(folderId, keys.Nils), "remove Nils");
      await eventually(
        () => vera.store.list({ all: true }),
        (photos) => photos.every((photo) => photo.name !== "nils-old.jpg"),
        "Nils's photo leaves Vera's phone",
      );
      await admin.stop();
      await net.peer("Phone", admin.storageDir);
      const back = await net.peer("Nils", nils.storageDir);
      const album = await eventually(
        () => albumIn(back.store, shareKey),
        (f) => f?.notice?.kind === "removed" && f.role === "reader",
        "Nils hears he was removed",
        60_000,
      );
      const listed = (await back.store.list({ all: true })).filter((x) => x.folderId === album!.id);
      t.ok(
        listed.some((x) => x.name === "nils-old.jpg"),
        "Nils still lists his photo",
      );
    },
  },
  {
    name: "remove: someone else who waits through the invite link keeps waiting, and an Accept lets them in",
    async run(net, t) {
      const admin = await net.peer("Phone");
      const desktop = await net.peer("Desktop");
      const tablet = await net.peer("Tablet");
      const created = await admin.store.createFolder("Trip");
      if (created[0]) throw created[0];
      const { id: folderId, shareKey, invite } = created[1].folder;
      const adminIdentity = (admin.store.debugState() as { identityDrive: string }).identityDrive;
      const askAs = (who: Peer) =>
        who.store.ask({
          code: invite!.code,
          owner: adminIdentity,
        });

      t.noErr(await askAs(desktop), "Desktop asks");
      const first = await eventually(
        () => admin.store.requests(),
        (r) => r.requests.length === 1,
        "Desktop's ask on the Admin",
      );
      const desktopKey = first.requests[0].requesterKey;
      t.noErr(await admin.store.respond(folderId, desktopKey, true, "member"), "accept Desktop");
      await eventually(
        async () => (await desktop.store.folders()).folders.find((f) => !f.pending),
        (f) => f?.role === "member",
        "Desktop is a Collaborator",
      );

      t.noErr(await askAs(tablet), "Tablet asks");
      const waiting = await eventually(
        () => admin.store.requests(),
        (r) => r.requests.length === 1,
        "Tablet's ask on the Admin",
      );
      const tabletKey = waiting.requests[0].requesterKey;

      t.noErr(await admin.store.removeMember(folderId, desktopKey), "remove Desktop");
      const still = await admin.store.requests();
      t.eq(still.requests.length, 1, "only Tablet waits after the Remove");
      t.eq(still.requests[0].requesterKey, tabletKey, "Tablet still waits after the Remove");
      t.eq(
        (await tablet.store.folders()).asks[0]?.status,
        "waiting",
        "Tablet's ask goes on after the Remove",
      );
      t.noErr(await admin.store.respond(folderId, tabletKey, true, "reader"), "accept Tablet");
      await eventually(
        () => albumIn(tablet.store, shareKey),
        (f) => f?.role === "reader" && !f.pending,
        "Tablet is a Viewer",
      );
    },
  },
  {
    name: "originals: a phone that cannot show HEIC gets the original with Download all, and no JPEG from another phone",
    async run(net, t) {
      const ada = await net.peer("Ada");
      const ben = await net.peer("Ben");
      const [failed, made] = await ada.store.createFolder("Trip", { kind: "originals" });
      if (failed) throw failed;
      const { id: folderId, shareKey } = made.folder;
      await askToJoin(ada, folderId, ben);
      const { requests } = await eventually(
        () => ada.store.requests(),
        (waiting) => waiting.requests.length === 1,
        "Ben's ask",
      );
      const benKey = requests[0]?.requesterKey ?? "";
      t.noErr(await ada.store.respond(folderId, benKey, true, "reader"), "Ada lets Ben in");
      const album = await eventually(
        () => albumIn(ben.store, shareKey),
        (found) => found?.role === "reader" && !found.pending,
        "Ben in the album",
      );
      const path = `${ada.storageDir}/cache/imports/originals/beach.heic`;
      net.writeFile(path, HEIC_PHOTO);
      t.noErr(await ada.store.addOriginal({ path, folderId, name: "beach.heic" }), "Ada adds");

      t.noErr(await ben.store.setShownFormats(["jpeg", "png", "webp"]), "Ben's page tells");
      t.noErr(await ben.store.setNetwork({ mobileData: false }), "Ben is on Wi-Fi");
      const change = { folderId: album?.id ?? "", isOn: true, mobileData: false };
      t.noErr(await ben.store.setKeepAll(change), "Ben turns on Download all");
      const albumKey = ben.albumKeyOf(shareKey);
      const [closed, drive] = await ben.drives.open(shareKey, { timeoutMs: 5_000, albumKey });
      if (closed) throw closed;
      await eventually(
        async () => {
          await ben.store.list({ all: true });
          return pathsHere(drive, "/photos");
        },
        (here) => here.length === 1,
        "the original on Ben's phone",
      );
      t.eq(await pathsHere(drive, "/made"), [], "JPEGs on Ben's phone");
    },
  },
  {
    name: "originals: a phone clears its photo once another phone has it, and stays without it after a restart",
    async run(net, t) {
      const ada = await net.peer("Ada");
      const ben = await net.peer("Ben");
      const [failed, made] = await ada.store.createFolder("Trip", { kind: "originals" });
      if (failed) throw failed;
      const { id: folderId, shareKey } = made.folder;
      await askToJoin(ada, folderId, ben);
      const { requests } = await eventually(
        () => ada.store.requests(),
        (waiting) => waiting.requests.length === 1,
        "Ben's ask",
      );
      const benKey = requests[0]?.requesterKey ?? "";
      t.noErr(await ada.store.respond(folderId, benKey, true, "reader"), "Ada lets Ben in");
      const album = await eventually(
        () => albumIn(ben.store, shareKey),
        (found) => found?.role === "reader" && !found.pending,
        "Ben in the album",
      );
      const path = `${ada.storageDir}/cache/imports/originals/beach.heic`;
      net.writeFile(path, HEIC_PHOTO);
      const [refused, added] = await ada.store.addOriginal({ path, folderId, name: "beach.heic" });
      if (refused) throw refused;
      const { id } = added.photo;
      const [denied, alone] = await ada.store.clearSpace({ folderId, ids: [id] });
      if (denied) throw denied;
      t.eq(alone.kept, [{ why: "nobodyConfirmed", count: 1 }], "kept while nobody else has it");

      t.noErr(await ben.store.setShownFormats(["jpeg", "png", "webp", "heic"]), "Ben's page tells");
      t.noErr(await ben.store.setNetwork({ mobileData: false }), "Ben is on Wi-Fi");
      const change = { folderId: album?.id ?? "", isOn: true, mobileData: false };
      t.noErr(await ben.store.setKeepAll(change), "Ben turns on Download all");
      await eventually(
        async () => {
          await ben.store.list({ all: true });
          return ada.store.list();
        },
        ([photo]) => photo?.mark === "elsewhere",
        "Ada's phone knows that Ben has the photo",
      );
      // Sent to Ben just now, so it counts as in use for the first 10 seconds.
      const cleared = await eventually(
        async () => (await ada.store.clearSpace({ folderId, ids: [id] }))[1],
        (result) => result?.cleared === 1,
        "Ada's photo cleared",
        30_000,
      );
      t.eq(cleared?.kept, [], "photos kept");

      await ada.stop();
      const back = await net.peer("Ada", ada.storageDir);
      const [photo] = await back.store.list();
      t.eq(photo?.originalState, "cleared", "the photo after a restart");
      const [unread, report] = await back.store.storage();
      if (unread) throw unread;
      t.eq(report.isSpaceOwed, undefined, "space still to be given back");
      const albumKey = back.albumKeyOf(shareKey);
      const [closed, drive] = await back.drives.open(shareKey, { timeoutMs: 5_000, albumKey });
      if (closed) throw closed;
      t.eq(await pathsHere(drive, "/photos"), [], "originals on Ada's phone");
      const file = `/photos/${id}.heic`;
      t.eq(await drive.download(file, { timeoutMs: 20_000 }), "here", "Ben's phone gives it back");
    },
  },
];

/** An Admin with a one-photo album, and a joiner that has asked through its invite code. */
async function askedAlbum(net: Net, joinerOpts?: Parameters<Net["peer"]>[2]) {
  const admin = await net.peer("Phone");
  const joiner = await net.peer("Desktop", undefined, joinerOpts);
  const created = await admin.store.createFolder("Lisbon");
  if (created[0]) throw created[0];
  const { id: folderId, shareKey, invite } = created[1].folder;
  if (!invite) throw new Error("the creator's album has no invite code");
  const added = await admin.store.addBytes("a.jpg", new Uint8Array([211, 2, 3]), folderId);
  if (added[0]) throw added[0];
  const adminIdentity = (admin.store.debugState() as { identityDrive: string }).identityDrive;
  const asked = await joiner.store.ask({
    code: invite.code,
    owner: adminIdentity,
  });
  if (asked[0]) throw asked[0];
  return { admin, joiner, folderId, shareKey, invite, adminIdentity };
}

/** The files in a folder of a drive whose bytes are on the phone that opened it. */
async function pathsHere(drive: Drive, folder: string): Promise<string[]> {
  const here: string[] = [];
  for await (const { path } of drive.list(folder)) if (await drive.has(path)) here.push(path);
  return here;
}

/** An Admin (Phone) with an album and a friend's phone (Kari) that shares no album with it. */
async function friendSetup(net: Net, friendKnowsAdmin: boolean) {
  const friends: string[] = [];
  const admin = await net.peer("Phone");
  const friend = await net.peer("Kari", undefined, { friends });
  const idOf = (p: Peer) => (p.store.debugState() as { identityDrive: string }).identityDrive;
  if (friendKnowsAdmin) friends.push(idOf(admin));
  const created = await admin.store.createFolder("Lisbon");
  if (created[0]) throw created[0];
  return { admin, friend, folderId: created[1].folder.id, friendIdentity: idOf(friend) };
}

/** An Admin (Phone) with an album and two friends' phones (Kari, Ole) that both list it as a friend. */
async function twoFriendSetup(net: Net, adminOptions?: { offerReachMs: number }) {
  const friends: string[] = [];
  const admin = await net.peer("Phone", undefined, adminOptions);
  const idOf = (p: Peer) => (p.store.debugState() as { identityDrive: string }).identityDrive;
  const kariPeer = await net.peer("Kari", undefined, { friends });
  const olePeer = await net.peer("Ole", undefined, { friends });
  friends.push(idOf(admin));
  const created = await admin.store.createFolder("Lisbon");
  if (created[0]) throw created[0];
  return {
    admin,
    kari: { peer: kariPeer, identity: idOf(kariPeer) },
    ole: { peer: olePeer, identity: idOf(olePeer) },
    folderId: created[1].folder.id,
  };
}

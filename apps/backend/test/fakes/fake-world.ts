/**
 * In-memory p2p world (#200). A hub owns the nodes; each node has its own
 * storage and a `FakeDriveStore` over it. Nodes replicate while connected (a
 * longer copy flows from any connected holder, not only the writer) and keep
 * what they replicated after a disconnect. Drive sharing is per world, so two
 * worlds never see each other's keys.
 *
 * A `FakePeerNetwork` attaches to the same hub: networks that joined one topic,
 * at least one of them serving it, get a connection. The serving rule a phone's
 * network was started with decides which drives pass between it and each other phone.
 */
import type {
  Drive,
  DriveEntry,
  DriveStore,
  IdentityProof,
  IdentitySignature,
  OpenResult,
  WholeHere,
  WholeHereOptions,
  ClearedDeleted,
  DeletedEntry,
} from "../../src/ports/drive-store.ts";
import type { MayServe, PeerEvent, PeerNetwork } from "../../src/ports/peer-network.ts";
import { copyFile } from "../../src/drive-copy.ts";
import { openFakeWriter, readFakeRange } from "./fake-streams.ts";
import type { DriveNode, DriveWorld } from "../contracts/drive-store.contract.ts";
import type { PeerNode, PeerWorld } from "../contracts/peer-network.contract.ts";
import { PEER_PROTOCOL } from "../../src/versions.ts";
import { Either } from "@mantaq/utils";
import { createHash, randomBytes } from "node:crypto";
import {
  type XwingKeyPair,
  xwingKeyPair,
  xwingOpen,
  xwingSeal,
} from "../../src/adapters/x-wing.ts";
import { createPathUses } from "../../src/adapters/hyper-drive-store-uses.ts";
import { Readable } from "node:stream";
import { join } from "node:path";
import type { Files } from "../../src/ports/files.ts";
import { albumKeyIn } from "../p2p-scenarios.ts";

export type FakeWorldOptions = {
  /** Delay before a remote drive with this key is ready; `Infinity` never resolves. */
  readyDelayMs?: (key: string) => number;
  /** When true, `list` on a drive with this key throws. */
  unreachable?: (key: string) => boolean;
  /** A device keeps the older versions it has when the writer clears them, as a real one does. */
  keepsOlderVersions?: boolean;
};

type StoredFile = {
  bytes: Uint8Array;
  metadata: Record<string, unknown>;
  /** Set when this node dropped the bytes but still knows the entry; the real length. */
  clearedSize?: number;
};

type Replica = {
  key: string;
  /** True only on the node that created the drive: a replica is read-only, like a remote Hyperdrive. */
  writable: boolean;
  files: Map<string, StoredFile>;
  /** The files as they were at each version: `history[v]` is the state at version v. */
  history: Map<string, StoredFile>[];
  length: number;
  listeners: Set<() => void>;
  /** Set by `keepOnly`: the one path whose bytes this replica holds, now and in later versions. */
  keptOnly?: string;
  /** Files whose bytes `clear` dropped on this device: older versions that hold them read as cleared. */
  clearedHere?: Set<StoredFile>;
  /** Files `clearWhenIdle` dropped: as on a real drive they come back when they are read, not by themselves. */
  letGo: Set<string>;
  /** When a file last went from this device to another, by path. */
  sentAt: Map<string, number>;
  /** Files of another device that were read here, so their bytes came over. */
  fetched: Set<string>;
  /** The path the last write put; undefined when the last write was a delete. */
  lastPut?: string;
};

export type FakeNode = {
  id: string;
  connected: boolean;
  /** Survives store restarts. */
  replicas: Map<string, Replica>;
  /** namespace ("" for identity) to key. */
  ownKeys: Map<string, string>;
  /** The serving rule of this phone's network, kept after a close until the next start. Without one its drives go to everybody. */
  mayServe?: MayServe;
  /** Asked before each write to one of its drives; throws when the app was killed. */
  beforeWrite?: () => void;
};

export type FakeHub = {
  nodes: Set<FakeNode>;
  networks: Set<NetworkState>;
  options: FakeWorldOptions;
  /** publicKey to the identity key it signs for and its secret. */
  signers: Map<string, { identityKey: string; secret: string }>;
  /** sealed id to the box key it was sealed for and its message. */
  sealed: Map<string, { pub: string; message: Uint8Array }>;
  /** drive key to the album key (hex, or undefined for plain) its owner last opened it with. */
  writerAlbumKeys: Map<string, string | undefined>;
};

/**
 * The album key a phone opens `driveKey` with, read from the phone's own saved record the way
 * photo-store's `driveAlbumKey` picks it. Undefined for a plain album or a key the phone does not hold.
 */
export interface AlbumKeyForOptions {
  driveKey: string;
  /** The album (folder record id) being opened; see `albumKeyIn`. */
  folderId?: string;
}

export function albumKeyFor(
  phone: { fs: Pick<Files, "readFileSync">; storageDir: string },
  options: AlbumKeyForOptions,
): Uint8Array | undefined {
  let saved: string;
  try {
    saved = String(phone.fs.readFileSync(join(phone.storageDir, "justus.json"), "utf8"));
  } catch (error: unknown) {
    // A phone that never saved holds no record, so no album key.
    const isMissing = error instanceof Error && "code" in error && error.code === "ENOENT";
    if (isMissing) return undefined;
    throw error;
  }
  return albumKeyIn(saved, { driveKey: options.driveKey, folderId: options.folderId });
}

/** The X-Wing pair for a fake node, from a seed derived from its id. Same id, same pair. */
function xwingPairOf(nodeId: string): OpenResult<XwingKeyPair> {
  const seed = createHash("sha256").update(`xwing:${nodeId}`).digest();
  const result = xwingKeyPair(new Uint8Array(seed));
  if (Either.isLeft(result)) return [result[0], null];
  return [null, result[1]];
}

interface FakeXwingSealForOptions {
  plain: Uint8Array;
  associatedData: Uint8Array;
}

interface FakeXwingOpenOptions {
  associatedData: Uint8Array;
}

function sha256Hex(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

function fakeSignature(secret: string, message: Uint8Array): string {
  return createHash("sha512")
    .update(`sig:${secret}:${Buffer.from(message).toString("hex")}`)
    .digest("hex");
}

export function createFakeHub(options: FakeWorldOptions = {}): FakeHub {
  return {
    nodes: new Set(),
    networks: new Set(),
    options,
    signers: new Map(),
    sealed: new Map(),
    writerAlbumKeys: new Map(),
  };
}

export function addFakeNode(hub: FakeHub): FakeNode {
  const node: FakeNode = {
    id: randomBytes(8).toString("hex"),
    connected: false,
    replicas: new Map(),
    ownKeys: new Map(),
  };
  hub.nodes.add(node);
  return node;
}

export function connectedNodes(hub: FakeHub): FakeNode[] {
  return [...hub.nodes].filter((node) => node.connected);
}

interface OwnsDriveOptions {
  node: FakeNode;
  key: string;
}

/** True when the drive `key` is one of this node's own drives (the writer's phone). */
function ownsDrive(options: OwnsDriveOptions): boolean {
  return [...options.node.ownKeys.values()].includes(options.key);
}

function emptyReplica(options: { key: string; writable: boolean }): Replica {
  return {
    ...options,
    files: new Map(),
    history: [new Map()],
    length: 0,
    listeners: new Set(),
    letGo: new Set(),
    sentAt: new Map(),
    fetched: new Set(),
  };
}

/** Remote changes surface after the writer's call has returned, like a replicated append. */
function notifyLater(replica: Replica): void {
  setImmediate(() => {
    for (const listener of replica.listeners) {
      if (replica.listeners.has(listener)) listener();
    }
  });
}

/** True when `path` is a file of one of `ids`: `/photos/<id>.`, `/photos/<id>/`, and the same under `/thumbs`. */
function photoOf(path: string, ids: readonly string[]): boolean {
  return ids.some((id) =>
    ["/photos/", "/thumbs/"].some(
      (dir) => path.startsWith(`${dir}${id}.`) || path.startsWith(`${dir}${id}/`),
    ),
  );
}

function clearedCopy(file: StoredFile): StoredFile {
  return {
    bytes: new Uint8Array(),
    metadata: file.metadata,
    clearedSize: file.clearedSize ?? file.bytes.length,
  };
}

function withoutClearedBytes(
  replica: Replica,
  files: Map<string, StoredFile>,
): Map<string, StoredFile> {
  const cleared = replica.clearedHere;
  if (!cleared) return files;
  return new Map(
    [...files].map(([p, f]): [string, StoredFile] => [p, cleared.has(f) ? clearedCopy(f) : f]),
  );
}

/** Replaces the replica's maps with new ones that hold only `path`'s bytes; the shared maps are never mutated. */
function clearAllBut(replica: Replica, path: string): void {
  const only = (files: Map<string, StoredFile>) =>
    new Map(
      [...files].map(([p, file]): [string, StoredFile] => [
        p,
        p === path || file.clearedSize !== undefined ? file : clearedCopy(file),
      ]),
    );
  replica.files = only(replica.files);
  replica.history = replica.history.map(only);
}

/**
 * When `path` is the replica's only file and its last write put it, drops every older version
 * (the fake's form of clearing the file index) and returns true; else changes nothing.
 */
function clearOlderVersions(replica: Replica, path: string): boolean {
  const only = [...replica.files.keys()];
  if (only.length !== 1 || only[0] !== path || replica.lastPut !== path) return false;
  replica.history = replica.history.map((files, v) => (v === replica.length ? files : new Map()));
  return true;
}

/** True when both phones give each other the drive `key`: a phone that refuses it does not fetch it there either. */
function passesBetween(key: string, phones: { one: FakeNode; other: FakeNode }): boolean {
  const { one, other } = phones;
  const discoveryKey = sha256Hex(`disc:${key}`);
  const gives = [
    one.mayServe?.({ identity: other.ownKeys.get(""), discoveryKey }) ?? true,
    other.mayServe?.({ identity: one.ownKeys.get(""), discoveryKey }) ?? true,
  ];
  return gives.every(Boolean);
}

/** Brings the connected holders of `key` up to the longest copy that reaches them, also through each other. */
function replicateKey(options: { hub: FakeHub; key: string }): void {
  const { hub, key } = options;
  let left = connectedNodes(hub).filter((node) => node.replicas.has(key));
  while (left.length > 0) {
    const group = left.splice(0, 1);
    for (const one of group) {
      const near = left.filter((other) => passesBetween(key, { one, other }));
      group.push(...near);
      left = left.filter((node) => !near.includes(node));
    }
    levelCopies(
      group.flatMap((node) => node.replicas.get(key) ?? []),
      hub.options,
    );
  }
}

interface FilesAfterOptions {
  before: Replica;
  source: Replica;
}

/** The files of `source`, with the bytes that `before` holds: neither side's clears reach the other. */
function filesAfter({ before, source }: FilesAfterOptions): Map<string, StoredFile> {
  const merged = [...source.files].map(([path, file]): [string, StoredFile] => {
    const old = before.files.get(path);
    // A cleared copy keeps the metadata object, so the same object means the same version.
    if (old?.metadata !== file.metadata) return [path, file];
    if (before.letGo.has(path)) return [path, old];
    return [path, file.clearedSize === undefined ? file : old];
  });
  return new Map(merged);
}

/** Brings `holders` up to the longest copy among them. */
function levelCopies(holders: Replica[], options: FakeWorldOptions): void {
  let source: Replica | undefined;
  for (const replica of holders) {
    if (!source || replica.length > source.length) source = replica;
  }
  if (!source) return;
  for (const target of holders) {
    for (const [path, file] of target.files) {
      if (file.clearedSize === undefined || target.keptOnly !== undefined) continue;
      if (target.letGo.has(path)) continue;
      const held = holders
        .map((h) => h.files.get(path))
        .find((f) => f && f.clearedSize === undefined);
      if (!held) continue;
      target.files.set(path, held);
      notifyLater(target);
    }
    if (target.length >= source.length) continue;
    target.files = filesAfter({ before: target, source });
    const known = options.keepsOlderVersions ? target.length + 1 : 0;
    target.history = [...target.history.slice(0, known), ...source.history.slice(known)];
    target.length = source.length;
    target.lastPut = source.lastPut;
    if (target.keptOnly !== undefined) {
      clearAllBut(target, target.keptOnly);
      clearOlderVersions(target, target.keptOnly);
    }
    notifyLater(target);
  }
}

export function setFakeNodeConnected(options: {
  hub: FakeHub;
  node: FakeNode;
  connected: boolean;
}): void {
  options.node.connected = options.connected;
  if (options.connected) replicateAll(options.hub);
}

function replicateAll(hub: FakeHub): void {
  const keys = new Set<string>();
  for (const node of hub.nodes) for (const key of node.replicas.keys()) keys.add(key);
  for (const key of keys) replicateKey({ hub, key });
}

type Entry = {
  drive: Drive;
  refs: number;
  close(): void;
};

/** An album key must be exactly 32 bytes; the message never carries the key itself. */
function albumKeyError(albumKey: Uint8Array | undefined): Error | undefined {
  if (albumKey && albumKey.length !== 32) return new Error("album key must be 32 bytes");
  return undefined;
}

function sessionClosed(): Error {
  return new Error("SESSION_CLOSED: drive is closed");
}

interface WrittenAtOptions {
  path: string;
  version: number;
}

/** The first version with the copy of `path` that `version` has. */
function writtenAt(replica: Replica, options: WrittenAtOptions): number | undefined {
  const { path, version } = options;
  const file = replica.history[version]?.get(path);
  if (file === undefined) return undefined;
  let first = version;
  while (replica.history[first - 1]?.get(path) === file) first -= 1;
  return first;
}

function makeEntry(options: { hub: FakeHub; node: FakeNode; replica: Replica }): Entry {
  const { hub, node, replica } = options;
  const key = replica.key;
  const state = { closed: false };
  const uses = createPathUses();
  const unsubscribers = new Set<() => void>();

  function assertOpen(): void {
    if (state.closed) throw sessionClosed();
  }

  /** Connected devices that hold the bytes of `path`. */
  function holdersOf(path: string): Replica[] {
    if (!node.connected) return [];
    const others = connectedNodes(hub)
      .filter((other) => other !== node && passesBetween(key, { one: node, other }))
      .flatMap((other) => other.replicas.get(key) ?? []);
    // Refused before, and given now that it asks again.
    if (others.some(({ length }) => length > replica.length)) replicateKey({ hub, key });
    return others.filter((other) => {
      const file = other.files.get(path);
      return file !== undefined && file.clearedSize === undefined;
    });
  }

  /** What a read does on a real drive: fetches bytes that are not here, and the holder remembers sending them. */
  function fetchFor(path: string): void {
    const isMissing = replica.letGo.delete(path);
    if (isMissing) replicateKey({ hub, key });
    const isFirst = (isMissing || !replica.writable) && !replica.fetched.has(path);
    if (!isFirst || replica.files.get(path)?.clearedSize !== undefined) return;
    const [holder] = holdersOf(path);
    if (!holder) return;
    replica.fetched.add(path);
    holder.sentAt.set(path, Date.now());
  }

  function write(change: () => void): void {
    assertOpen();
    if (!replica.writable) throw new Error("Drive is not writable");
    change();
    replica.length++;
    replica.history[replica.length] = new Map(replica.files);
    for (const listener of replica.listeners) listener();
    replicateKey({ hub, key });
  }

  const drive: Drive = {
    key,
    discoveryKey: sha256Hex(`disc:${key}`),
    async readSmall(path, maxBytes, opts) {
      assertOpen();
      const hold = uses.held(path);
      if (hold) await hold;
      fetchFor(path);
      const file = replica.files.get(path);
      const isEmpty = !replica.writable && replica.length === 0;
      if ((isEmpty || file?.clearedSize !== undefined) && opts?.older === false) {
        throw Object.assign(new Error(`${path} is not here`), { code: "REQUEST_TIMEOUT" });
      }
      const isTooLarge = file !== undefined && file.bytes.length > maxBytes;
      if (isTooLarge && opts?.older === false) {
        throw new Error(`${path} is larger than ${maxBytes} bytes`);
      }
      if (!file || file.clearedSize !== undefined || file.bytes.length > maxBytes) return undefined;
      return Buffer.from(file.bytes).toString("utf8");
    },
    async download(path) {
      assertOpen();
      const hold = uses.held(path);
      if (hold) await hold;
      fetchFor(path);
      if (!replica.files.has(path)) return "missing";
      if (replica.files.get(path)?.clearedSize === undefined) return "here";
      return "timedOut";
    },
    async has(path) {
      assertOpen();
      const file = replica.files.get(path);
      return file !== undefined && file.clearedSize === undefined;
    },
    async wholeHere(path, { bytes }) {
      return state.closed ? "unknown" : wholeHereOf(replica.files.get(path), { bytes });
    },
    async bytesHere(path) {
      assertOpen();
      const file = replica.files.get(path);
      return file !== undefined && file.clearedSize === undefined ? file.bytes.byteLength : 0;
    },
    async readRange(path, opts) {
      assertOpen();
      const hold = uses.held(path);
      if (hold) await hold;
      fetchFor(path);
      const read = readFakeRange(replica.files.get(path), opts);
      if (read.kind === "open") read.stream.on("close", uses.enter(path));
      return read;
    },
    writeStream(path, opts) {
      return openFakeWriter((bytes) => drive.put(path, bytes, opts));
    },
    async copyTo(path, to, opts) {
      return copyFile({ from: drive, to, path, timeoutMs: opts.timeoutMs });
    },
    async readBytes(path) {
      assertOpen();
      const hold = uses.held(path);
      if (hold) await hold;
      fetchFor(path);
      const file = replica.files.get(path);
      return file && file.clearedSize === undefined ? new Uint8Array(file.bytes) : undefined;
    },
    async put(path, bytes, opts) {
      node.beforeWrite?.();
      write(() => {
        replica.files.set(path, { bytes: new Uint8Array(bytes), metadata: opts?.metadata ?? {} });
        replica.lastPut = path;
      });
    },
    async del(path) {
      node.beforeWrite?.();
      write(() => {
        replica.files.delete(path);
        replica.lastPut = undefined;
      });
    },
    async clear(path) {
      assertOpen();
      const file = replica.files.get(path);
      if (!file) return;
      (replica.clearedHere ??= new Set()).add(file);
      replica.files.set(path, clearedCopy(file));
      replicateKey({ hub, key });
    },
    async clearWhenIdle(path, opts) {
      assertOpen();
      const cleared = await uses.alone(path, {
        timeoutMs: opts.timeoutMs,
        async work() {
          const file = replica.files.get(path);
          if (!file || file.clearedSize !== undefined) return;
          (replica.clearedHere ??= new Set()).add(file);
          replica.files.set(path, clearedCopy(file));
          replica.letGo.add(path);
          replica.fetched.delete(path);
        },
      });
      return cleared.kind === "done" ? "cleared" : "busy";
    },
    async sentWithin(path, ms) {
      assertOpen();
      const at = replica.sentAt.get(path);
      return (await drive.has(path)) && at !== undefined && Date.now() - at <= ms;
    },
    async heldByPeer(path) {
      assertOpen();
      if (!replica.files.has(path)) return "unknown";
      return holdersOf(path).length > 0 ? "yes" : "no";
    },
    async keepOnly(path): Promise<OpenResult<{ olderVersionsCleared: boolean }>> {
      assertOpen();
      const file = replica.files.get(path);
      if (!file || file.clearedSize !== undefined) {
        return [new Error(`${path} is not on this device`), null];
      }
      replica.keptOnly = path;
      clearAllBut(replica, path);
      return [null, { olderVersionsCleared: clearOlderVersions(replica, path) }];
    },
    async clearDeleted({ keepsAll, beforeClear }): Promise<OpenResult<ClearedDeleted>> {
      assertOpen();
      if (replica.writable) return [new Error("this device writes the drive"), null];
      if (replica.length === 0) return [new Error("the drive has not synced yet"), null];
      if (hub.options.unreachable?.(key)) return [new Error("fake drive unreachable"), null];
      const live = replica.files;
      const found = { paths: new Set(live.keys()), version: replica.length };
      if (keepsAll?.(found.paths)) return [null, { ...found, keptAll: true }];
      if (beforeClear && !(await beforeClear(found.paths))) {
        return [null, { ...found, isPostponed: true }];
      }
      replica.history = replica.history.map(
        (files) =>
          new Map(
            [...files].map(([p, file]): [string, StoredFile] => [
              p,
              live.get(p) === file || file.clearedSize !== undefined ? file : clearedCopy(file),
            ]),
          ),
      );
      return [null, found];
    },
    async clearEveryVersion(ids): Promise<OpenResult<{ cleared: number }>> {
      assertOpen();
      if (replica.writable) return [new Error("this device writes the drive"), null];
      if (replica.length === 0) return [new Error("the drive has not synced yet"), null];
      if (hub.options.unreachable?.(key)) return [new Error("fake drive unreachable"), null];
      const current = [...replica.files]
        .filter(([p, f]) => f.clearedSize === undefined && !photoOf(p, ids))
        .map(([, f]) => f);
      const usedByLive = (file: StoredFile) =>
        current.some((f) => f === file || Buffer.from(f.bytes).equals(Buffer.from(file.bytes)));
      let cleared = 0;
      replica.history = replica.history.map(
        (files) =>
          new Map(
            [...files].map(([p, file]): [string, StoredFile] => {
              if (!photoOf(p, ids) || file.clearedSize !== undefined || usedByLive(file)) {
                return [p, file];
              }
              cleared += file.bytes.length;
              return [p, clearedCopy(file)];
            }),
          ),
      );
      return [null, { cleared }];
    },
    async deletedSince(version, { dir }) {
      const deleted: DeletedEntry[] = [];
      for (let at = version; at < replica.length; at += 1) {
        const [old, next] = [replica.history[at], replica.history[at + 1]];
        for (const [path, file] of old ?? []) {
          if (!path.startsWith(`${dir}/`) || next?.has(path) !== false) continue;
          const size = file.clearedSize ?? file.bytes.length;
          deleted.push({ path, size, metadata: file.metadata, version: at });
        }
      }
      return deleted;
    },
    async *list(dir) {
      assertOpen();
      if (hub.options.unreachable?.(key)) throw new Error("fake drive unreachable");
      const prefix = dir.endsWith("/") ? dir : `${dir}/`;
      const paths = [...replica.files.keys()].sort((x, y) =>
        Buffer.compare(Buffer.from(x), Buffer.from(y)),
      );
      for (const path of paths) {
        const file = replica.files.get(path);
        if (!file || path === dir || !path.startsWith(prefix)) continue;
        const listed: DriveEntry = {
          path,
          size: file.clearedSize ?? file.bytes.length,
          metadata: file.metadata,
          version: writtenAt(replica, { path, version: replica.length }),
        };
        yield listed;
      }
    },
    async fetchIndex() {
      // A fake copy always arrives whole.
      assertOpen();
      return "nothing";
    },
    createReadStream(path) {
      assertOpen();
      return Readable.from([replica.files.get(path)?.bytes ?? new Uint8Array()]);
    },
    onChange(callback) {
      assertOpen();
      replica.listeners.add(callback);
      function unsubscribe() {
        replica.listeners.delete(callback);
        unsubscribers.delete(unsubscribe);
      }
      unsubscribers.add(unsubscribe);
      return unsubscribe;
    },
    async update() {
      assertOpen();
    },
    async updateFrom() {
      assertOpen();
      return drive.stats().peers > 0;
    },
    version() {
      assertOpen();
      return replica.length;
    },
    async writtenAt(path) {
      assertOpen();
      return writtenAt(replica, { path, version: replica.length });
    },
    stats() {
      assertOpen();
      if (!node.connected) return { length: replica.length, peers: 0 };
      const peers = connectedNodes(hub).filter(
        (other) => other !== node && other.replicas.has(key),
      ).length;
      return { length: replica.length, peers };
    },
  };
  function close(): void {
    state.closed = true;
    for (const unsubscribe of unsubscribers) unsubscribe();
  }

  return { drive, refs: 0, close };
}

async function waitReady(options: { hub: FakeHub; key: string }): Promise<void> {
  const delay = options.hub.options.readyDelayMs?.(options.key) ?? 0;
  if (delay === Infinity) return new Promise<void>(() => {});
  if (delay > 0) await new Promise<void>((resolve) => setTimeout(resolve, delay));
}

function wholeHereOf(file: StoredFile | undefined, options: WholeHereOptions): WholeHere {
  if (file === undefined || file.clearedSize !== undefined) return "notHere";
  const { byteLength } = file.bytes;
  return byteLength === (options.bytes ?? byteLength) ? "here" : "unknown";
}

/** A read-only view of a replica's files at a version; reads follow the live drive's closing. */
function makeCopy(options: {
  live: Drive;
  version: number;
  files: Map<string, StoredFile>;
}): Drive {
  const { live, version } = options;
  const files = new Map(options.files);
  const readOnly = (): never => {
    throw new Error("read-only copy");
  };
  const copy: Drive = {
    key: live.key,
    discoveryKey: live.discoveryKey,
    async readSmall(path, maxBytes) {
      const file = files.get(path);
      if (!file || file.clearedSize !== undefined || file.bytes.length > maxBytes) return undefined;
      return Buffer.from(file.bytes).toString("utf8");
    },
    async download(path) {
      return files.has(path) ? "here" : "missing";
    },
    async readBytes(path) {
      const file = files.get(path);
      return file && file.clearedSize === undefined ? new Uint8Array(file.bytes) : undefined;
    },
    async has(path) {
      const file = files.get(path);
      return file !== undefined && file.clearedSize === undefined;
    },
    wholeHere: async (path, { bytes }) => wholeHereOf(files.get(path), { bytes }),
    async bytesHere(path) {
      const file = files.get(path);
      return file !== undefined && file.clearedSize === undefined ? file.bytes.byteLength : 0;
    },
    readRange: async (path, opts) => readFakeRange(files.get(path), opts),
    writeStream: () => readOnly(),
    copyTo: (path, to, opts) => copyFile({ from: copy, to, path, timeoutMs: opts.timeoutMs }),
    put: async () => readOnly(),
    del: async () => readOnly(),
    clear: async () => readOnly(),
    keepOnly: async () => readOnly(),
    clearDeleted: async () => [new Error("read-only copy"), null],
    async clearWhenIdle(path, opts) {
      const cleared = await live.clearWhenIdle(path, opts);
      const file = files.get(path);
      if (cleared === "cleared" && file) files.set(path, clearedCopy(file));
      return cleared;
    },
    sentWithin: (path, ms) => live.sentWithin(path, ms),
    heldByPeer: (path, opts) => live.heldByPeer(path, opts),
    clearEveryVersion: async () => [new Error("read-only copy"), null],
    async deletedSince(since, opts) {
      const deleted = await live.deletedSince(since, opts);
      return deleted.filter((each) => each.version < version);
    },
    async *list(dir) {
      const prefix = dir.endsWith("/") ? dir : `${dir}/`;
      const paths = [...files.keys()].sort((x, y) =>
        Buffer.compare(Buffer.from(x), Buffer.from(y)),
      );
      for (const path of paths) {
        const file = files.get(path);
        if (!file || path === dir || !path.startsWith(prefix)) continue;
        const writtenVersion = await live.writtenAt(path);
        const size = file.clearedSize ?? file.bytes.length;
        yield { path, size, metadata: file.metadata, version: writtenVersion };
      }
    },
    fetchIndex: async () => "nothing",
    createReadStream(path) {
      return Readable.from([files.get(path)?.bytes ?? new Uint8Array()]);
    },
    onChange: () => () => {},
    version: () => version,
    writtenAt: async (path) => (files.has(path) ? live.writtenAt(path) : undefined),
    stats: () => ({ length: version, peers: live.stats().peers }),
    async update() {},
    updateFrom: () => Promise.resolve(false),
  };
  return copy;
}

interface FakeDriveStoreDeps {
  hub: FakeHub;
  node: FakeNode;
}

/** Options for `openOwn`: the album key the own drive must be opened with. */
interface FakeOpenOwnOptions {
  albumKey?: Uint8Array;
}

/** Options for `open` and `openAt`: how long to wait for the drive, and its album key. */
interface FakeOpenOptions {
  timeoutMs: number;
  albumKey?: Uint8Array;
}

export function createFakeDriveStore(deps: FakeDriveStoreDeps): DriveStore {
  const { hub, node } = deps;
  const entries = new Map<string, Entry>();
  const copies = new Map<Drive, Drive>();
  /** The album key each open drive was opened with (hex), or undefined for a plain drive. */
  const albumKeys = new Map<string, string | undefined>();
  /** The drive of each core, by discovery key; kept after the drive closes. */
  const drivesOfCores = new Map<string, string>();
  const placedListeners = new Set<(driveKey: string, options: { isMoved: boolean }) => void>();
  let closed = false;

  function placeCores(key: string): void {
    const index = sha256Hex(`disc:${key}`);
    if (drivesOfCores.has(index)) return;
    drivesOfCores.set(index, key);
    drivesOfCores.set(sha256Hex(`disc:${key}:blobs`), key);
    for (const listener of placedListeners) listener(key, { isMoved: false });
  }

  function assertOpen(): void {
    if (closed) throw new Error("store is closed");
  }

  /** This node's own drive in `namespace`: its key, created with its replica on first use, without opening it. */
  function ownDriveKey(namespace: string): { key: string; replica: Replica | undefined } {
    let key = node.ownKeys.get(namespace);
    if (!key) {
      key = sha256Hex(`key:${node.id}:${namespace}`);
      node.ownKeys.set(namespace, key);
      node.replicas.set(key, emptyReplica({ key, writable: true }));
    }
    return { key, replica: node.replicas.get(key) };
  }

  /** An error when the drive is open with a different album key (as the adapter reports it). */
  interface KeyMismatchOptions {
    key: string;
    albumKey: string | undefined;
  }

  function keyMismatch(options: KeyMismatchOptions): Error | undefined {
    const { key, albumKey } = options;
    if (!entries.has(key) || albumKeys.get(key) === albumKey) return undefined;
    const short = key.slice(0, 8);
    return new Error(`drive ${short} is open with another album key`);
  }

  interface AcquireOptions {
    replica: Replica;
    albumKey?: string;
  }

  function acquire(options: AcquireOptions): Drive {
    const { replica, albumKey } = options;
    let entry = entries.get(replica.key);
    if (!entry) {
      entry = makeEntry({ hub, node, replica });
      entries.set(replica.key, entry);
      albumKeys.set(replica.key, albumKey);
      placeCores(replica.key);
    }
    entry.refs++;
    return entry.drive;
  }

  function closeEntry(options: { entry: Entry; key: string }): void {
    options.entry.close();
    entries.delete(options.key);
    albumKeys.delete(options.key);
  }

  return {
    async ready() {
      assertOpen();
    },
    discoveryKeyOf: (key) => sha256Hex(`disc:${key}`),
    driveOfCore: (discoveryKey) => drivesOfCores.get(discoveryKey),
    async drivesUnder(albumKey) {
      const wanted = Buffer.from(albumKey).toString("hex");
      // Found on the disk by what the writer sealed it with, whoever opened it, and whether it is open now.
      return [...node.replicas.values()].flatMap(({ key, length, writable }) =>
        length > 0 && hub.writerAlbumKeys.get(key) === wanted ? { key, isOwn: writable } : [],
      );
    },
    onDrivePlaced(listener) {
      placedListeners.add(listener);
      return () => placedListeners.delete(listener);
    },
    keyOf(namespace: string): Promise<string> {
      if (closed) return Promise.reject(new Error("store is closed"));
      return Promise.resolve(ownDriveKey(namespace).key);
    },
    openOwn(namespace = "", options?: FakeOpenOwnOptions): Promise<Drive> {
      if (closed) return Promise.reject(new Error("store is closed"));
      const keyError = albumKeyError(options?.albumKey);
      if (keyError) return Promise.reject(keyError);
      const { key, replica } = ownDriveKey(namespace);
      if (!replica) return Promise.reject(new Error("own drive missing"));
      const albumKey = options?.albumKey && Buffer.from(options.albumKey).toString("hex");
      const mismatch = keyMismatch({ key, albumKey });
      if (mismatch) return Promise.reject(mismatch);
      hub.writerAlbumKeys.set(key, albumKey);
      return Promise.resolve(acquire({ replica, albumKey }));
    },
    async signAsIdentity(message): Promise<OpenResult<IdentitySignature>> {
      if (closed) return [new Error("store is closed"), null];
      const own = await this.openOwn("");
      const identityKey = own.key;
      await this.release(own);
      const publicKey = sha256Hex(`pub:${node.id}`);
      let entry = hub.signers.get(publicKey);
      if (!entry) {
        entry = { identityKey, secret: randomBytes(32).toString("hex") };
        hub.signers.set(publicKey, entry);
      }
      return [null, { publicKey, signature: fakeSignature(entry.secret, message) }];
    },
    async boxPublicKey(): Promise<OpenResult<string>> {
      if (closed) return [new Error("store is closed"), null];
      return [null, sha256Hex(`box:${node.id}`)];
    },
    sealFor(boxPublicKey, message): OpenResult<string> {
      if (!/^[0-9a-f]{64}$/i.test(boxPublicKey)) return [new Error("box key is not 64 hex"), null];
      const id = randomBytes(32).toString("hex");
      hub.sealed.set(id, { pub: boxPublicKey.toLowerCase(), message: new Uint8Array(message) });
      return [null, id];
    },
    async openSealed(sealed): Promise<OpenResult<Uint8Array>> {
      if (closed) return [new Error("store is closed"), null];
      const entry = hub.sealed.get(sealed.toLowerCase());
      if (!entry || entry.pub !== sha256Hex(`box:${node.id}`)) {
        return [new Error("not sealed to this phone"), null];
      }
      return [null, new Uint8Array(entry.message)];
    },
    xwingPublicKey(): Promise<OpenResult<string>> {
      if (closed) return Promise.resolve([new Error("store is closed"), null]);
      const [err, pair] = xwingPairOf(node.id);
      return Promise.resolve(
        err ? [err, null] : [null, Buffer.from(pair.publicKey).toString("hex")],
      );
    },
    newAlbumKey(): OpenResult<{ id: string; key: string }> {
      const key = randomBytes(32).toString("hex");
      const id = createHash("sha256")
        .update("justus-albumkey-id/v1")
        .update(Buffer.from(key, "hex"))
        .digest("hex")
        .slice(0, 16);
      return [null, { key, id }];
    },
    xwingSealFor(publicKey: string, sealOptions: FakeXwingSealForOptions): OpenResult<string> {
      if (!/^[0-9a-f]{2432}$/i.test(publicKey)) {
        return [new Error("x-wing key is not 2432 hex"), null];
      }
      const sealed = xwingSeal(Buffer.from(publicKey, "hex"), {
        plain: sealOptions.plain,
        associatedData: sealOptions.associatedData,
        random: (length) => new Uint8Array(randomBytes(length)),
      });
      if (Either.isLeft(sealed)) return [sealed[0], null];
      return [null, Buffer.from(sealed[1]).toString("hex")];
    },
    xwingOpen(sealed: string, openOptions: FakeXwingOpenOptions): Promise<OpenResult<Uint8Array>> {
      if (closed) return Promise.resolve([new Error("store is closed"), null]);
      const [err, pair] = xwingPairOf(node.id);
      if (err) return Promise.resolve([err, null]);
      const opened = xwingOpen(pair.secretKey, {
        sealed: Buffer.from(sealed, "hex"),
        associatedData: openOptions.associatedData,
      });
      if (Either.isLeft(opened)) return Promise.resolve([opened[0], null]);
      return Promise.resolve([null, opened[1]]);
    },
    verifyIdentity(proof: IdentityProof): boolean {
      if (!/^[0-9a-f]{64}$/i.test(proof.identityKey)) return false;
      if (!/^[0-9a-f]{64}$/i.test(proof.publicKey)) return false;
      if (!/^[0-9a-f]{128}$/i.test(proof.signature)) return false;
      const entry = hub.signers.get(proof.publicKey.toLowerCase());
      if (!entry || entry.identityKey !== proof.identityKey.toLowerCase()) return false;
      return fakeSignature(entry.secret, proof.message) === proof.signature.toLowerCase();
    },
    async open(key, options: FakeOpenOptions): Promise<OpenResult<Drive>> {
      assertOpen();
      const keyError = albumKeyError(options.albumKey);
      if (keyError) return [keyError, null];
      const albumKey = options.albumKey && Buffer.from(options.albumKey).toString("hex");
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timedOut = new Promise<"timeout" | "ready">((resolve) => {
        timer = setTimeout(() => resolve("timeout"), options.timeoutMs);
      });
      const outcome = await Promise.race([
        waitReady({ hub, key }).then((): "timeout" | "ready" => "ready"),
        timedOut,
      ]);
      clearTimeout(timer);
      if (outcome === "timeout") return [new Error(`drive ${key.slice(0, 8)} not ready`), null];
      let replica = node.replicas.get(key);
      if (!replica) {
        replica = emptyReplica({ key, writable: false });
        node.replicas.set(key, replica);
        placeCores(key);
        replicateKey({ hub, key });
      }
      const mismatch = keyMismatch({ key, albumKey });
      if (mismatch) return [mismatch, null];
      if (ownsDrive({ node, key })) {
        hub.writerAlbumKeys.set(key, albumKey);
      } else if (hub.writerAlbumKeys.has(key) && hub.writerAlbumKeys.get(key) !== albumKey) {
        return [new Error("drive is encrypted with another album key"), null];
      }
      return [null, acquire({ replica, albumKey })];
    },
    async openAt(key, version, options: FakeOpenOptions): Promise<OpenResult<Drive>> {
      const [err, live] = await this.open(key, options);
      if (err || !live) return [err ?? new Error("open returned no drive"), null];
      const replica = node.replicas.get(key);
      const deadline = Date.now() + options.timeoutMs;
      while (!replica || replica.length < version) {
        if (Date.now() >= deadline) {
          await this.release(live);
          return [new Error(`drive ${key.slice(0, 8)} did not reach version ${version}`), null];
        }
        await new Promise<void>((resolve) => setTimeout(resolve, 20));
      }
      const copy = makeCopy({
        live,
        version,
        files: withoutClearedBytes(replica, replica.history[version] ?? new Map()),
      });
      copies.set(copy, live);
      return [null, copy];
    },
    async release(drive) {
      const liveOfCopy = copies.get(drive);
      if (liveOfCopy) {
        copies.delete(drive);
        await this.release(liveOfCopy);
        return;
      }
      const entry = entries.get(drive.key);
      if (!entry || entry.drive !== drive) return;
      entry.refs--;
      if (entry.refs <= 0) closeEntry({ entry, key: drive.key });
    },
    async giveSpaceBack() {
      assertOpen();
      return "given";
    },
    isLocked: () => Promise.resolve(false),
    async purge(key) {
      assertOpen();
      const entry = entries.get(key);
      if (entry) closeEntry({ entry, key });
      const replica = node.replicas.get(key);
      if (!replica) return;
      if (replica.writable) {
        replica.files = new Map();
        replica.history = [new Map()];
        replica.length = 0;
      } else {
        node.replicas.delete(key);
      }
    },
    async close() {
      closed = true;
      for (const [key, entry] of entries) closeEntry({ entry, key });
    },
  };
}

/** A fake {@link DriveWorld} per `world()` call, each with its own hub. */
export function fakeDriveWorlds(options: FakeWorldOptions = {}): { world(): DriveWorld } {
  return {
    world() {
      const hub = createFakeHub(options);
      return {
        async node(): Promise<DriveNode> {
          const node = addFakeNode(hub);
          let store = createFakeDriveStore({ hub, node });
          return {
            get store() {
              return store;
            },
            async connect() {
              setFakeNodeConnected({ hub, node, connected: true });
            },
            async disconnect() {
              setFakeNodeConnected({ hub, node, connected: false });
            },
            async restart() {
              node.connected = false;
              await store.close();
              store = createFakeDriveStore({ hub, node });
              return store;
            },
          };
        },
        async close() {},
      };
    },
  };
}

type NetworkState = {
  peerKey: string;
  identityKey: string;
  protocol: number;
  /** A protocol-1 phone: opens no version channel, so no `version` event is emitted. */
  legacy: boolean;
  onEvent: (e: PeerEvent) => void;
  /** topic to whether this network serves it. */
  joins: Map<string, { server: boolean }>;
  /** announced: `connected` was emitted, so `disconnected` may follow. proven: `proven` was emitted on this side. */
  conns: Map<
    number,
    { other: NetworkState; otherConn: number; announced: boolean; proven: boolean }
  >;
  closed: boolean;
};

let connSeq = 0;

function linked(a: NetworkState, b: NetworkState): boolean {
  for (const link of a.conns.values()) if (link.other === b) return true;
  return false;
}

function shareServedTopic(a: NetworkState, b: NetworkState): boolean {
  for (const [topic, mine] of a.joins) {
    const theirs = b.joins.get(topic);
    if (theirs && (mine.server || theirs.server)) return true;
  }
  return false;
}

/** Connects every pair that now shares a topic one of them serves. Events arrive after the caller returns, like a socket. */
function matchNetworks(hub: FakeHub): void {
  const all = [...hub.networks].filter((n) => !n.closed);
  for (const [i, a] of all.entries()) {
    for (const b of all.slice(i + 1)) {
      if (linked(a, b) || !shareServedTopic(a, b)) continue;
      const aConn = ++connSeq;
      const bConn = ++connSeq;
      const aLink = { other: b, otherConn: bConn, announced: false, proven: false };
      const bLink = { other: a, otherConn: aConn, announced: false, proven: false };
      a.conns.set(aConn, aLink);
      b.conns.set(bConn, bLink);
      setImmediate(() => {
        if (!a.conns.has(aConn) || !b.conns.has(bConn)) return;
        aLink.announced = true;
        bLink.announced = true;
        a.onEvent({ type: "connected", conn: aConn, peerKey: b.peerKey, initiator: true });
        b.onEvent({ type: "connected", conn: bConn, peerKey: a.peerKey, initiator: false });
        if (!a.legacy && !b.legacy) {
          a.onEvent({ type: "version", conn: aConn, protocol: b.protocol });
          b.onEvent({ type: "version", conn: bConn, protocol: a.protocol });
        }
        a.onEvent({ type: "identified", conn: aConn, identityKey: b.identityKey });
        b.onEvent({ type: "identified", conn: bConn, identityKey: a.identityKey });
        aLink.proven = true;
        bLink.proven = true;
        a.onEvent({ type: "proven", conn: aConn, identity: b.identityKey });
        b.onEvent({ type: "proven", conn: bConn, identity: a.identityKey });
        replicateAll(hub);
      });
    }
  }
}

function dropConn(options: { state: NetworkState; conn: number }): void {
  const link = options.state.conns.get(options.conn);
  if (!link) return;
  options.state.conns.delete(options.conn);
  link.other.conns.delete(link.otherConn);
  if (!link.announced) return;
  options.state.onEvent({ type: "disconnected", conn: options.conn, peerKey: link.other.peerKey });
  link.other.onEvent({
    type: "disconnected",
    conn: link.otherConn,
    peerKey: options.state.peerKey,
  });
}

interface FakePeerNetworkOptions {
  hub: FakeHub;
  /** The phone whose drives this network carries. Without one it carries none. */
  node?: FakeNode;
  legacy?: boolean;
}

/** Each call is a new network with a fresh random peer key, unrelated to any identity key. */
export function createFakePeerNetwork(options: FakePeerNetworkOptions): PeerNetwork {
  const { hub, node } = options;
  const state: NetworkState = {
    peerKey: randomBytes(32).toString("hex"),
    identityKey: "",
    protocol: PEER_PROTOCOL,
    legacy: options.legacy ?? false,
    onEvent: () => {},
    joins: new Map(),
    conns: new Map(),
    closed: false,
  };
  hub.networks.add(state);

  return {
    peerKey() {
      return state.peerKey;
    },
    start(identityKey, onEvent, protocol, mayServe) {
      state.identityKey = identityKey;
      state.onEvent = onEvent;
      if (protocol !== undefined) state.protocol = protocol;
      if (!node) return;
      node.mayServe = mayServe;
      replicateAll(hub);
    },
    sendAnswer(conn, answer) {
      if (state.closed) return false;
      const link = state.conns.get(conn);
      if (!link || !link.announced) return false;
      // The wire is JSON: the receiver gets a copy, never the sender's object.
      const value: unknown = JSON.parse(JSON.stringify(answer));
      const { other, otherConn } = link;
      setImmediate(() => {
        if (!other.conns.has(otherConn)) return;
        other.onEvent({ type: "answer", conn: otherConn, value });
      });
      return true;
    },
    sendPicture(conn, picture) {
      if (state.closed) return false;
      const link = state.conns.get(conn);
      // Like the real channel: nothing goes out before both sides have proven.
      if (!link || !link.announced || !link.proven) return false;
      const { other, otherConn } = link;
      const copy = picture && new Uint8Array(picture);
      setImmediate(() => {
        const receiverProven = other.conns.get(otherConn)?.proven === true;
        if (!receiverProven) return;
        other.onEvent({ type: "picture", conn: otherConn, picture: copy });
      });
      return true;
    },
    drop(conn) {
      dropConn({ state, conn });
    },
    servingChanged() {
      setImmediate(() => replicateAll(hub));
    },
    join(topic, opts) {
      if (state.closed) return;
      const existing = state.joins.get(topic);
      if (existing && (existing.server || !opts.server)) return;
      state.joins.set(topic, { server: opts.server });
      matchNetworks(hub);
    },
    leave(topic) {
      state.joins.delete(topic);
    },
    findPeers() {
      // Joining already connects everything reachable; there is no lookup to repeat.
    },
    connectionCount() {
      return state.conns.size;
    },
    debug() {
      return {
        swarmKey: state.peerKey,
        swarmConnections: state.conns.size,
        joins: [...state.joins].map(([topic, join]) => ({ topic, served: join.server })),
      };
    },
    async close() {
      if (state.closed) return;
      for (const conn of state.conns.keys()) dropConn({ state, conn });
      state.closed = true;
      state.joins.clear();
      hub.networks.delete(state);
    },
  };
}

/** A fake {@link PeerWorld} per `world()` call, each with its own hub. */
export function fakePeerWorlds(): { world(): PeerWorld } {
  return {
    world() {
      const hub = createFakeHub();
      const nodes: PeerNode[] = [];
      return {
        async node(opts?: { legacy?: boolean }) {
          const identityKey = randomBytes(32).toString("hex");
          const events: PeerEvent[] = [];
          function build(): PeerNetwork {
            const network = createFakePeerNetwork({ hub, legacy: opts?.legacy });
            network.start(identityKey, (e) => events.push(e));
            return network;
          }
          let network = build();
          const node: PeerNode = {
            get network() {
              return network;
            },
            identityKey,
            events,
            async restart() {
              await network.close();
              network = build();
              return network;
            },
          };
          nodes.push(node);
          return node;
        },
        topic: () => randomBytes(32).toString("hex"),
        async close() {
          for (const node of nodes) await node.network.close();
        },
      };
    },
  };
}

import { Either } from "@mantaq/utils";
import { short, type P2pLog } from "../p2p-log";
import { copyFile } from "../drive-copy";
import {
  LOCAL_LOOKUP_MS,
  blobsWithin,
  countBytesHere,
  eachWithin,
  forgetEntries,
  hasFile,
  listenBlocks,
  localBytes,
  openRange,
  noAnswerWithin,
  withinOrThrow,
} from "./drive-range";
import { isTimeout } from "../ports/drive-timeout";
import { untilSilent } from "./until-silent";
import { BLOCK_BYTES, openDriveWriter, sweepOpenWrite } from "./drive-writer";
import { type Blob, hasOurShape } from "./file-blocks";
import { fetchStoppable } from "./hyper-drive-store-fetch";
import {
  type BlockSpan,
  type LateBlocks,
  type SentLog,
  createLateBlocks,
  createSentLog,
  findHolder,
  hearSentBlocks,
  hasSpan,
} from "./hyper-drive-store-peers";
import { type PathUses, createPathUses } from "./hyper-drive-store-uses";
import { createIdleCompactor } from "./idle-compactor";
import { keepProofs } from "./kept-proofs";
import { INDEX_KEY_PREFIX, createNewestEntries } from "./newest-entries";
import { outside } from "./outside-range";
import { createPlacedCores } from "./placed-cores";
import { type CompactOptions, returnSpace } from "./space-returner";
import { storedDrivesUnder } from "./stored-drives";
import { keepUsedCoresOpen } from "./used-cores";
import {
  type Need,
  createReadableVersions,
  entryOf,
  lastBlock,
  smallFile,
  wholeFolder,
} from "./readable-version";
import {
  type ReadRangeOptions,
  type ClearDeletedOptions,
  type ClearedDeleted,
  type DeletedEntry,
  type Drive,
  type DownloadResult,
  type DriveEntry,
  type DriveStore,
  type FileBytes,
  type SentBlock,
  type IdentityProof,
  type IdentitySignature,
  type ListOptions,
  type ReadSmallOptions,
  type OpenResult,
  type RangeRead,
  type WholeHere,
  type WholeHereOptions,
  StoreLockedError,
} from "../ports/drive-store";
import Corestore from "corestore";
import Hypercore from "hypercore";
import crypto from "hypercore-crypto";
import Hyperdrive from "hyperdrive";
import Protomux from "protomux";
import { type XwingKeyPair, xwingKeyPair, xwingOpen, xwingSeal } from "./x-wing";

/** The cores a drive is made of; their discovery keys are set once the drive is open. */
type DriveCores = {
  discoveryKey?: Buffer;
  blobs?: { core?: { discoveryKey?: Buffer } };
  close(): Promise<void>;
  purge(): Promise<void>;
};

/** A connection to a peer, as hypercore hands it back. */
type AskStream = { noiseStream: unknown };

/** `albumKey` is the hex encryption key the drive was opened with, or undefined for a plain drive. */
type Entry = {
  raw: any;
  drive: Drive;
  refs: number;
  albumKey: string | undefined;
  closeReads(): Promise<void>;
};

export type HyperDriveStore = DriveStore & {
  /**
   * Replicates every core over a connection, or those `mayOffer` allows by discovery key (64 hex).
   * Not on the port: only the composition root hands it to the network.
   */
  replicate(conn: unknown, mayOffer?: (discoveryKey: string) => boolean): unknown;
  /** Keeps the cores a peer asks for before `replicate` waiting instead of refused. Call `answer` once, after `replicate`. */
  holdAsks(conn: { destroy(): void }): { answer(): void };
  /**
   * Told each block of a photo or video file that arrives from another phone. One listener; not on the port: only the composition root uses it.
   */
  onFileBytes(listener: (arrival: FileBytes) => void): void;
  /** Told each block of a photo or video file that is sent to another phone. As for `onFileBytes`. */
  onBlockSent(listener: (block: SentBlock) => void): void;
};

interface AcquireOptions {
  albumKey: string | undefined;
  make: () => Promise<Entry>;
}

interface OpenOptions {
  timeoutMs: number;
  albumKey?: Uint8Array;
}

interface OpenAtOptions extends OpenOptions {
  version: number;
}

interface OpenRemoteOptions {
  timeoutMs: number;
  albumKey: Uint8Array | undefined;
}

interface TrackOptions {
  albumKey: string | undefined;
}

interface OpenOwnOptions {
  albumKey?: Uint8Array;
}

interface NamesIdOptions {
  ids: readonly string[];
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

const HEX64 = /^[0-9a-f]{64}$/i;
/** An X-Wing public key: 1216 bytes as 2432 hex. */
const HEX_XWING_PUBLIC_KEY = /^[0-9a-f]{2432}$/i;

interface XwingSealForOptions {
  plain: Uint8Array;
  associatedData: Uint8Array;
}

interface XwingOpenOptions {
  associatedData: Uint8Array;
}

function toHex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("hex");
}

/** An album key must be exactly 32 bytes; the message never carries the key itself. */
function albumKeyError(albumKey: Uint8Array | undefined): Error | undefined {
  if (albumKey && albumKey.length !== 32) return new Error("album key must be 32 bytes");
  return undefined;
}

/** A promise as a value: the error it rejects with, or the result. */
function settled<T>(work: Promise<T>): Promise<OpenResult<T>> {
  return work.then(
    (value): OpenResult<T> => [null, value],
    (e: unknown): OpenResult<T> => [e instanceof Error ? e : new Error(String(e)), null],
  );
}

function toOpenResult<T>(result: Either<Error, T>): OpenResult<T> {
  if (Either.isLeft(result)) return [result[0], null];
  return [null, result[1]];
}

/** True when `proof` is a signature by the signer of the drive `proof.identityKey`. Never throws. */
function verifyIdentityProof(proof: IdentityProof): boolean {
  try {
    const { identityKey, publicKey, signature, message } = proof;
    if (!/^[0-9a-f]{64}$/i.test(identityKey)) return false;
    if (!/^[0-9a-f]{64}$/i.test(publicKey)) return false;
    if (!/^[0-9a-f]{128}$/i.test(signature)) return false;
    const pub = Buffer.from(publicKey, "hex");
    if (!Hypercore.key(pub).equals(Buffer.from(identityKey, "hex"))) return false;
    return crypto.verify(Buffer.from(message), Buffer.from(signature, "hex"), pub);
  } catch {
    return false;
  }
}

/**
 * How many cores a peer may ask for before its identity is settled. Two per person and album:
 * a hundred albums of ten people come to about 2,000. More than this is no honest phone.
 */
const MAX_HELD_ASKS = 10_000;

interface RefuseOptions {
  mayOffer: (discoveryKey: string) => boolean;
  log: P2pLog;
}

/**
 * Every core goes onto a connection through `createChannel`, whether it was open before the connection,
 * opened later or was asked for by the peer, and Hypercore takes null as "not on this one". The peer's
 * channel for that core closes; the connection and its other cores go on. Only cores give a channel an id.
 */
function refuseCores(conn: unknown, options: RefuseOptions): void {
  const { mayOffer, log } = options;
  const mux = Protomux.from(conn);
  const createChannel = mux.createChannel.bind(mux);
  mux.createChannel = (options: { id?: Uint8Array | null }) =>
    options.id && !allows(options.id) ? null : createChannel(options);

  /** A rule that throws refuses: most cores are attached where nobody catches. */
  function allows(id: Uint8Array): boolean {
    try {
      return mayOffer(toHex(id));
    } catch (error: unknown) {
      log("error", { where: "replicate.rule", err: errText(error) });
      return false;
    }
  }
}

/** Maps a raw Hyperdrive list entry to the port's `DriveEntry`. */
export function toDriveEntry(e: any): DriveEntry {
  return {
    path: e.key,
    size: e.value?.blob?.byteLength ?? 0,
    metadata: e.value?.metadata ?? {},
    ...(typeof e.seq === "number" ? { version: e.seq + 1 } : {}),
  };
}

function readOnlyCopy(): never {
  throw new Error("read-only copy");
}

/** How long a read without a limit waits for connected peers to send what it lacks before it reads an older version. */
const NEWEST_WAIT_MS = 5_000;

interface ReadFromOptions {
  /** What the read needs of the version it goes through. */
  need: Need;
  /** How long the read may wait for peers. */
  waitMs?: number;
  /** As in `FindOptions`. */
  keepsAsking?: () => boolean;
}

interface ReadSmallFromOptions {
  /** What the read needs of the version it goes through. */
  need: Need;
  /** How long to wait for peers. */
  waitMs: number;
}

interface OpenFromOptions {
  /** How long to wait for peers. */
  waitMs: number;
}

/** A read's timeout and when the read started. */
interface ReadBudget {
  timeoutMs: number;
  started: number;
}

/** Deleting bytes only marks them: the disk is given back when the store is compacted. A deleted video is worth one, a few photos are not. */
const COMPACT_MIN_BYTES = 64 * 1024 * 1024;
const COMPACT_IDLE_MS = 30_000;

const WRITE_TRIES = 3;
const WRITE_RETRY_MS = 500;

/** What went on lately with the files of one drive: kept when the drive closes, shared by its copies. */
interface FileActivity {
  uses: PathUses;
  sent: SentLog;
  late: LateBlocks;
}

interface WrapOptions {
  /** Set for a read-only copy at a version: the drive it is a copy of, which knows what is on this device. */
  copyOf?: any;
  activity: FileActivity;
  /** Rejects while the store takes no writes. */
  untilUnlocked: () => Promise<void>;
  /** Told how many bytes of files were deleted from this device. */
  onCleared?: (bytes: number) => void;
  /** Told when files are read or written. */
  onUsed?: () => void;
  /** Told each block of a file that arrives from another phone. */
  onFileBytes?: (arrival: FileBytes) => void;
}

/** Folders a photo's files and thumbnails are stored in. */
const DRIVE_DIR_PHOTOS = "/photos";
const DRIVE_DIR_THUMBS = "/thumbs";

/** A phone sent part of a file this lately can still be waiting for the rest. */
const RECEIVING_MS = 10_000;

interface EveryFileOptions {
  /** Default: from the start. */
  from?: number;
  version: number;
  timeoutMs: number;
}

interface WrittenFile {
  path: string;
  /** The version just before it was written or deleted. */
  before: number;
  range: [number, number] | undefined;
}

interface EveryFile {
  files: WrittenFile[];
  complete: boolean;
}

interface FoundFile {
  kind: "file";
  core: any;
  span: BlockSpan;
  byteLength: number;
}

/** What the index on this device says of a file. */
type FileLookup =
  | FoundFile
  /** The newest version has no such file. */
  | { kind: "none" }
  /** Its entry, or the block that names the store of its bytes, is not on this device. */
  | { kind: "unknown" };

function wrap(raw: any, wrapOpts: WrapOptions): { drive: Drive; closeReads(): Promise<void> } {
  const readOnly = wrapOpts.copyOf !== undefined;
  const live = wrapOpts.copyOf ?? raw;
  const { uses, sent, late } = wrapOpts.activity;
  if (raw.blobs) sent.watch(raw.blobs.core);
  else raw.on("blobs", (blobs: any) => sent.watch(blobs.core));
  /** Whatever this or the listener throws stays here, out of hypercore. */
  function onBlock(bytes: number): void {
    try {
      wrapOpts.onFileBytes?.({ driveKey: toHex(raw.key), bytes });
    } catch {
      // A listener's failure is its own: the download goes on.
    }
  }
  listenBlocks(raw, { onBlock });
  /** The live download of the file index that `keepOnly` runs, and the block it starts from. */
  let liveIndex: { from: number; range: { destroy(): void } } | undefined;
  let growthWatched = false;
  /** Off once `keepOnly` keeps one file here, or the drive closes: what a read lacked is not wanted any more. */
  let mayKeepAsking = true;
  const keepsAsking = () => mayKeepAsking;
  /** Reads under way, and the clear of stored bytes that holds new reads back. A clear that overlaps a read can leave the read waiting for a block for good. */
  const reading = new Set<Promise<unknown>>();
  let clearing: Promise<unknown> | undefined;
  /** The drive version up to which `clearEveryVersion` cleared each photo id. */
  const clearedAt = new Map<string, number>();
  /**
   * Every file written after `from` and up to `version`, oldest first, each with the blocks of its bytes, or none for
   * a delete. One read per entry of the index, so it grows with the drive and not with its square.
   * `complete` is false when a block of the index is on no phone that answers.
   */
  async function everyFile(options: EveryFileOptions): Promise<EveryFile> {
    const files: WrittenFile[] = [];
    let complete = true;
    // Block 0 is the header of the index.
    for (let seq = Math.max(1, options.from ?? 1); seq < options.version; seq++) {
      // Asked by reading it: on a drive opened at a version, `has` misses blocks that are here.
      const canArrive = complete && (raw.core.peers?.length ?? 0) > 0;
      const wait = canArrive ? { timeout: options.timeoutMs } : { wait: false };
      const block = await raw.db.core.get(seq, wait).catch(() => undefined);
      if (!block) {
        complete = false;
        continue;
      }
      const { key, value } = await raw.db.getBySeq(seq);
      const blob = value?.blob;
      files.push({
        path: String(key).slice(INDEX_KEY_PREFIX.length),
        before: seq,
        range: blob ? [blob.blockOffset, blob.blockOffset + blob.blockLength] : undefined,
      });
    }
    return { files, complete };
  }
  /** True when an entry key (`/photos/<id>.ext`, `/thumbs/<id>.jpg`) belongs to one of the ids. */
  function namesId(key: string, options: NamesIdOptions): boolean {
    for (const dir of [DRIVE_DIR_PHOTOS, DRIVE_DIR_THUMBS]) {
      if (!key.startsWith(`${dir}/`)) continue;
      const base = key.slice(dir.length + 1);
      if (
        options.ids.some((i) => base === i || base.startsWith(`${i}.`) || base.startsWith(`${i}/`))
      )
        return true;
    }
    return false;
  }
  async function whileReading<T>(path: string, read: () => Promise<T>): Promise<T> {
    for (let hold = clearing ?? uses.held(path); hold; hold = clearing ?? uses.held(path)) {
      await hold;
    }
    wrapOpts.onUsed?.();
    late.wanted(path);
    const leave = uses.enter(path);
    const running = read();
    const tracked = running.then(
      () => {},
      () => {},
    );
    reading.add(tracked);
    try {
      return await running;
    } finally {
      reading.delete(tracked);
      leave();
    }
  }
  /** Runs `clear` while no read is under way and holds new reads back; an error when reads outlast `timeoutMs`. */
  async function clearingBlobs<T>(timeoutMs: number, clear: () => Promise<T>): Promise<T> {
    while (clearing) await clearing;
    let release = () => {};
    clearing = new Promise<void>((resolve) => {
      release = resolve;
    });
    try {
      if (!(await readsDone(timeoutMs))) throw new Error("reads are under way");
      return await clear();
    } finally {
      clearing = undefined;
      release();
    }
  }
  /** True when no read is under way, waiting at most `timeoutMs` for the ones that are. */
  async function readsDone(timeoutMs: number): Promise<boolean> {
    if (reading.size === 0) return true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), timeoutMs);
    });
    const done = Promise.allSettled(reading).then(() => true);
    try {
      return await Promise.race([done, timedOut]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** The checkouts that reads go through where the copy is behind, by version. */
  const behind = new Map<number, Promise<any>>();
  /** What the last list for the screen went through; a page's pictures are read there too. */
  let lastListed: any = raw;
  const lateListeners = new Set<() => void>();
  const versions = createReadableVersions(live, {
    ...(readOnly ? { copy: raw } : {}),
    onLate() {
      for (const listener of lateListeners) listener();
    },
  });

  const entries = createNewestEntries(live, readOnly ? { copy: raw } : {});
  /** Files opened by an older entry, because the newest version could not be looked up. */
  const openedOlder = new Set<string>();

  function checkoutAt(version: number): Promise<any> {
    const known = behind.get(version);
    if (known) return known;
    const checkout = live.checkout(version);
    listenBlocks(checkout, { onBlock });
    const ready = checkout.ready().then(() => checkout);
    ready.catch(() => behind.delete(version));
    behind.set(version, ready);
    return ready;
  }

  /**
   * What a read goes through. A copy of another device's drive can know a version of which only part
   * arrived, and when no phone gives the rest a read of it never ends. Then the read goes through the
   * newest version that has all it needs here, for an `openAt` copy up to its own. `onChange` fires
   * when a peer returns or the missing part comes. With no such version it is the newest, which waits.
   */
  async function readFrom(options: ReadFromOptions): Promise<any> {
    const { need, waitMs = NEWEST_WAIT_MS, keepsAsking } = options;
    if (live.core.writable || live.core.length === 0) return raw;
    const newest: number = raw.version;
    const version = await versions.find({ need, waitMs, keepsAsking });
    if (version === undefined || version >= newest) return raw;
    return checkoutAt(version);
  }

  /** `readFrom` for a small file with a time limit: an older version without the file does not mean that there is none. */
  async function readSmallFrom(path: string, options: ReadSmallFromOptions): Promise<any> {
    const from = await readFrom({ ...options, keepsAsking });
    return from === raw || (await from.entry(path, { wait: false })) ? from : raw;
  }

  /**
   * What a file is opened through: the newest version, after asking connected peers for what that takes. When it
   * does not come, the newest entry of the file that is here: it is never older than the one a list gave. With
   * none, or one that deletes the file, it is the newest version all the same, which waits.
   */
  async function openFrom(path: string, options: OpenFromOptions): Promise<any> {
    if (live.core.writable) return raw;
    if (await versions.isNewestHere({ need: entryOf(live, path), ...options })) return raw;
    const entry = await entries.find(path);
    if (!entry?.value) return raw;
    openedOlder.add(path);
    const source = {
      writable: false,
      core: live.core,
      blobs: raw.blobs,
      entry: () => Promise.resolve(entry),
      getBlobs: () => raw.getBlobs(),
    };
    listenBlocks(source, { onBlock });
    return source;
  }

  /** What a page's picture is opened through: what the last list read, if the way to the file is here. */
  async function pictureFrom(path: string, options: OpenFromOptions): Promise<any> {
    const listed = lastListed;
    if (live.core.writable || live.core.contiguousLength === live.core.length) return listed;
    const lookup = listed.entry(path, { wait: false });
    const isKnown = await withinOrThrow(lookup, { ms: LOCAL_LOOKUP_MS }).then(
      () => true,
      () => false,
    );
    return isKnown ? listed : openFrom(path, options);
  }

  /** Remembers what the screen lists. A copy that fills up is listed at one version after the other, and each keeps every entry it read in memory. */
  function showFrom(from: any): void {
    if (from === lastListed) return;
    if (lastListed !== raw) forgetEntries(lastListed);
    lastListed = from;
  }

  /** What a listing goes through. One that waits for no peer, or is of a copy, goes through an older version only when told to. */
  function listFrom(dir: string, options: ListOptions | undefined): Promise<any> | any {
    if (options?.older) return readFrom({ need: wholeFolder(live, dir), waitMs: 0 });
    return options?.wait === false || readOnly ? raw : readFrom({ need: lastBlock(raw) });
  }

  /** The blocks of the index that this drive is made of: those of an `openAt` copy end at its version. */
  function indexEnd(): number {
    return readOnly ? raw.version : live.core.length;
  }

  async function closeReads(): Promise<void> {
    mayKeepAsking = false;
    versions.forget();
    entries.forget();
    const old = [...behind.values()];
    behind.clear();
    lastListed = raw;
    await Promise.allSettled(old.map(async (ready) => (await ready).close()));
  }

  /** True when `path` is the only file and the last write put it; then every block between the header and that write is cleared. The header is already local: `getBlobs` read it. */
  async function clearOlderVersions(path: string): Promise<boolean> {
    const len: number = raw.core.length;
    const node: any = await withinOrThrow(raw.entry(path, { wait: false }), {
      ms: LOCAL_LOOKUP_MS,
    });
    if (!node || node.seq !== len - 1) return false;
    for await (const e of raw.list("/")) if (e.key !== path) return false;
    versions.forget();
    if (len > 2) await raw.core.clear(1, len - 1);
    entries.forget();
    return true;
  }

  /** Downloads the file index from block 0, or from its last block once older versions are cleared. */
  function followIndex(cleared: boolean): void {
    if (raw.core.writable) return;
    const from = cleared ? raw.core.length - 1 : 0;
    if (liveIndex && (!cleared || liveIndex.from === from)) return;
    liveIndex?.range.destroy();
    liveIndex = { from, range: raw.core.download({ start: from, end: -1 }) };
  }

  /** What is left of `timeoutMs` since `started`, at least 1 ms: the wait in `readFrom` counts against the file lookup. */
  function left(budget: ReadBudget): number {
    return Math.max(1, budget.timeoutMs - (Date.now() - budget.started));
  }

  /** The file's entry; an error once `timeoutMs` pass, also behind a lookup that waits without a limit. */
  function entryWithin(
    from: any,
    options: { path: string; timeoutMs: number; wait?: boolean },
  ): Promise<any> {
    const { path, timeoutMs, wait = true } = options;
    return withinOrThrow(from.entry(path, { timeout: timeoutMs, wait }), { ms: timeoutMs });
  }

  /** Keeps what a read opened, to close it when the read ends. */
  interface Opened {
    /** Throws once the read has ended: what opens later would stay open. */
    keep(session: any): Promise<any>;
  }

  interface PatientOptions<T> {
    need: Need;
    read: (from: any, opened: Opened) => Promise<T>;
  }

  /** Runs a read, and closes what it opened when it ends or `silence` comes. That also drops what it asked phones for. */
  async function readAndClose<T>(
    read: (opened: Opened) => Promise<T>,
    silence?: Promise<undefined>,
  ): Promise<T | undefined> {
    const sessions: any[] = [];
    let isOver = false;
    const answer = read({
      async keep(session) {
        sessions.push(session);
        if (isOver) await session.close();
        else await session.ready();
        if (isOver) throw new Error("the read has ended");
        return session;
      },
    });
    // Closing makes a given up read fail.
    answer.catch(() => {});
    try {
      return await (silence ? Promise.race([answer, silence]) : answer);
    } finally {
      isOver = true;
      await Promise.allSettled(sessions.map((session) => session.close()));
    }
  }

  /**
   * A read without a time limit. When the connection goes in the middle of it, as at a Remove, the rest never
   * comes. So it gives up then, and looks again for a version that is here. While a phone goes on sending it
   * waits, however slow that is: an older version can lack the file, and that would read as "there is none".
   * It stays in the version it began in, also when a newer one comes.
   */
  async function readPatiently<T>({ need, read }: PatientOptions<T>): Promise<T> {
    const isOwn = readOnly || raw.core.writable;
    while (true) {
      const from = await readFrom({ need });
      const isHere = from !== raw || isOwn;
      const silence = isHere ? undefined : untilSilent(raw.core);
      try {
        const done = await readAndClose(async (opened) => {
          if (isHere) return { answer: await read(from, opened) };
          await raw.update();
          const newest = await opened.keep(raw.checkout(raw.version));
          return { answer: await read(newest, opened) };
        }, silence?.comes);
        if (done) return done.answer;
      } finally {
        silence?.stop();
      }
    }
  }

  interface ReadPatientOptions {
    maxBytes: number;
  }

  /** The bytes of a small file; undefined when it is missing or larger than `maxBytes`. */
  function readWithoutLimit(
    path: string,
    { maxBytes }: ReadPatientOptions,
  ): Promise<Uint8Array | undefined> {
    return readPatiently({
      need: smallFile(live, { path, maxBytes }),
      async read(from, opened) {
        const node = await from.entry(path);
        const blob = node?.value?.blob;
        if (!blob || blob.byteLength > maxBytes) return undefined;
        // An empty file can have one empty block; more blocks than bytes is a lie.
        if (blob.blockLength > Math.max(1, blob.byteLength)) return undefined;
        const blobs = await raw.getBlobs();
        // A session of its own: closing it takes back what it asked phones for. `blobs.get` opens another one.
        const core = await opened.keep(blobs.core.session());
        const asked: Promise<Uint8Array>[] = [];
        for (let i = 0; i < blob.blockLength; i++) asked.push(core.get(blob.blockOffset + i));
        const bytes = Buffer.concat(await Promise.all(asked));
        return bytes.byteLength > maxBytes ? undefined : bytes;
      },
    });
  }

  interface ReadNewestOptions {
    maxBytes: number;
    timeoutMs: number;
  }

  /** Whether a small file can be read as the newest version has it, after asking connected peers for what is missing. */
  async function isNewestHere(path: string, options: ReadNewestOptions): Promise<boolean> {
    const { maxBytes, timeoutMs } = options;
    if (live.core.writable) return true;
    const newest: number = raw.version;
    const need = smallFile(live, { path, maxBytes });
    const version = await versions.find({ need, waitMs: timeoutMs, keepsAsking });
    return version !== undefined && version >= newest;
  }

  /** Never an older version: an error when the newest one is not all here in time, or the file is too large. */
  async function readNewestNow(
    path: string,
    options: ReadNewestOptions,
  ): Promise<string | undefined> {
    const { maxBytes, timeoutMs } = options;
    if (!(await isNewestHere(path, options))) throw noAnswerWithin(timeoutMs);
    const node = await entryWithin(raw, { path, timeoutMs: LOCAL_LOOKUP_MS });
    const size = node?.value?.blob?.byteLength;
    if (typeof size !== "number") return undefined;
    if (size > maxBytes) throw new Error(`${path} is larger than ${maxBytes} bytes`);
    const file = raw.get(path, { timeout: LOCAL_LOOKUP_MS });
    const bytes = await withinOrThrow<Uint8Array | null>(file, { ms: LOCAL_LOOKUP_MS });
    return bytes === null ? undefined : Buffer.from(bytes).toString("utf8");
  }

  async function areBytesHere(from: any, blob: Blob): Promise<boolean> {
    // Block 0 names the store of the bytes; without it `getBlobs` waits for a peer.
    if (!from.blobs && !(await live.core.has(0))) return false;
    const { core } = await from.getBlobs();
    const { blockOffset, blockLength } = blob;
    return blockLength === 0 || (await core.has(blockOffset, blockOffset + blockLength));
  }

  async function readSmallNow(
    path: string,
    maxBytes: number,
    opts: ReadSmallOptions | undefined,
  ): Promise<string | undefined> {
    if (!opts) {
      const bytes = await readWithoutLimit(path, { maxBytes });
      return bytes && Buffer.from(bytes).toString("utf8");
    }
    const { timeoutMs, wait } = opts;
    const started = Date.now();
    const need = smallFile(live, { path, maxBytes });
    const from =
      wait === false
        ? await readFrom({ need, waitMs: 0 })
        : await readSmallFrom(path, { need, waitMs: timeoutMs });
    const entryMs = left({ timeoutMs, started });
    const node = await entryWithin(from, { path, timeoutMs: entryMs, wait });
    const size = node?.value?.blob?.byteLength;
    if (typeof size === "number" && size > maxBytes) return undefined;
    // `get` waits without an end when nobody has the block that names the file bytes' store.
    if (node?.value?.blob) {
      if (wait === false && !(await areBytesHere(from, node.value.blob))) return undefined;
      const blobs = await blobsWithin(from, left({ timeoutMs, started }));
      if (!blobs && wait === false) throw noAnswerWithin(timeoutMs);
      if (!blobs) return undefined;
    }
    /** A blob nobody can serve inside the timeout reads as missing, like an absent path. */
    const file = withinOrThrow<any>(from.get(path, { timeout: timeoutMs }), { ms: timeoutMs });
    const bytes = await file.catch((e: unknown) => {
      if (isTimeout(e) && wait !== false) return undefined;
      throw e;
    });
    if (bytes === null || bytes === undefined || bytes.byteLength > maxBytes) return undefined;
    // Not TextDecoder: Bare has no global one (#201).
    return Buffer.from(bytes).toString("utf8");
  }

  async function downloadNow(path: string, timeoutMs: number): Promise<DownloadResult> {
    const started = Date.now();
    const download = uses.download(path);
    async function fetchNow(): Promise<DownloadResult> {
      const from = await openFrom(path, { waitMs: timeoutMs });
      const entryMs = left({ timeoutMs, started });
      return fetchStoppable(from, { path, timeoutMs, entryMs, download, onBlock });
    }
    const fetching = fetchNow();
    // A stopped one ends later, when nobody listens.
    fetching.catch(() => {});
    try {
      return await Promise.race([fetching, download.stopped.then(() => "timedOut" as const)]);
    } finally {
      download.end();
    }
  }

  /** The entry of `path` in the newest version, or else the newest one that is here. */
  async function entryHere(path: string): Promise<{ node: any; isNewest: boolean } | undefined> {
    // A drive written here has its whole index.
    if (live.core.writable) {
      return { node: await raw.entry(path, { wait: false }), isNewest: true };
    }
    let node: any;
    async function need(from: any, lookup: object): Promise<undefined> {
      node = await from.entry(path, lookup);
    }
    if (await versions.isNewestHere({ need, waitMs: 0 })) return { node, isNewest: true };
    const entry = await entries.find(path);
    return entry && { node: entry, isNewest: false };
  }

  async function lookUp(path: string): Promise<FileLookup> {
    const found = await entryHere(path);
    if (!found) return { kind: "unknown" };
    const { node, isNewest } = found;
    const blob: Blob | undefined = node?.value?.blob ?? undefined;
    const isFile = blob !== undefined && (raw.core.writable || hasOurShape(blob));
    if (!isFile) return { kind: isNewest ? "none" : "unknown" };
    // Block 0 names the store of the bytes; without it `getBlobs` waits for a peer.
    if (!raw.blobs && !(await live.core.has(0))) return { kind: "unknown" };
    const { core } = await raw.getBlobs();
    const span = { from: blob.blockOffset, to: blob.blockOffset + blob.blockLength };
    return { kind: "file", core, span, byteLength: blob.byteLength };
  }

  /** Never waits for a peer. Throws a timeout when it ran out of time, and "unknown" for any other failure. */
  function findHere(path: string): Promise<FileLookup> {
    const lookup = lookUp(path).catch((thrown: unknown): FileLookup => {
      if (isTimeout(thrown)) throw thrown;
      return { kind: "unknown" };
    });
    return withinOrThrow(lookup, { ms: LOCAL_LOOKUP_MS });
  }

  /** `findHere` for what needs to know: throws a timeout when it cannot be told. Undefined when there is no such file. */
  async function findOrThrow(path: string): Promise<FoundFile | undefined> {
    const found = await findHere(path);
    if (found.kind === "unknown") throw noAnswerWithin(0);
    return found.kind === "file" ? found : undefined;
  }

  async function wholeHere(path: string, options: WholeHereOptions): Promise<WholeHere> {
    try {
      const found = await findHere(path);
      if (found.kind === "unknown") return "unknown";
      if (found.kind === "none") return "notHere";
      const { core, span, byteLength } = found;
      const isHere = span.from === span.to || (await core.has(span.from, span.to));
      if (!isHere) return "notHere";
      return byteLength === (options.bytes ?? byteLength) ? "here" : "unknown";
    } catch {
      return "unknown";
    }
  }

  /** Clears a file nobody reads here, and disconnects the phones that were in the middle of getting it. */
  async function clearFile(path: string): Promise<void> {
    const file = await findOrThrow(path);
    if (!file) return;
    const { core, span } = file;
    const receiving = [...sent.receivers(span, RECEIVING_MS)].filter(
      (peer) => !hasSpan(peer, span),
    );
    const bytes = await localBytes(core, span);
    late.drop(core, { path, span });
    await core.clear(span.from, span.to);
    for (const peer of receiving) peer.stream.destroy();
    wrapOpts.onCleared?.(Math.min(bytes, file.byteLength));
  }

  /** For a picture a page loads. It can wait without an end, so only `clearWhenIdle` waits for it. */
  async function readPictureRange(path: string, opts: ReadRangeOptions): Promise<RangeRead> {
    for (let hold = uses.held(path); hold; hold = uses.held(path)) await hold;
    wrapOpts.onUsed?.();
    late.wanted(path);
    const leave = uses.enter(path);
    try {
      const from = await pictureFrom(path, { waitMs: opts.timeoutMs });
      const read = await openRange(from, path, opts);
      if (read.kind === "open") read.stream.on("close", leave);
      else leave();
      return read;
    } catch (error: unknown) {
      leave();
      throw error;
    }
  }

  /** Counts as a read under way until the stream closes, so `clearDeleted` waits for it. */
  function readRangeNow(path: string, opts: ReadRangeOptions): Promise<RangeRead> {
    if (opts.patient) return readPictureRange(path, opts);
    return new Promise((resolve, reject) => {
      whileReading(path, async () => {
        const from = await openFrom(path, { waitMs: opts.timeoutMs });
        const read = await openRange(from, path, opts);
        const closed =
          read.kind === "open"
            ? new Promise<void>((done) => read.stream.on("close", () => done()))
            : undefined;
        resolve(read);
        await closed;
      }).catch(reject);
    });
  }

  async function keepPath(path: string): Promise<OpenResult<{ olderVersionsCleared: boolean }>> {
    const missing: OpenResult<{ olderVersionsCleared: boolean }> = [
      new Error(`${path} is not on this device`),
      null,
    ];
    try {
      const node: any = await withinOrThrow(raw.entry(path, { wait: false }), {
        ms: LOCAL_LOOKUP_MS,
      }).catch((thrown: unknown) => {
        // Not known in time is not "not here": callers delete the drive on that.
        if (isTimeout(thrown)) throw thrown;
        return undefined;
      });
      const blob = node?.value?.blob;
      if (!blob) return missing;
      const blobs = await raw.getBlobs();
      const { blockOffset, blockLength } = blob;
      if (!(await blobs.core.has(blockOffset, blockOffset + blockLength))) return missing;
      mayKeepAsking = false;
      versions.forgetBytesBut(new Set([blockOffset]));
      if (blockOffset > 0) await blobs.core.clear(0, blockOffset);
      const end = blobs.core.length;
      if (end > blockOffset + blockLength) await blobs.core.clear(blockOffset + blockLength, end);
      const olderVersionsCleared = await clearOlderVersions(path);
      followIndex(olderVersionsCleared);
      return [null, { olderVersionsCleared }];
    } catch (e: unknown) {
      return [e instanceof Error ? e : new Error(String(e)), null];
    }
  }

  /** Each time the kept drive grows: fetch the new note, then keep again. Errors wait for the next append or start. */
  function keepOnGrowth(path: string): void {
    let chain: Promise<void> = Promise.resolve();
    raw.core.on("append", () => {
      chain = chain
        .then(async () => {
          await raw.get(path, { timeout: 10_000 });
          await keepPath(path);
        })
        .catch(() => {});
    });
  }
  const drive: Drive = {
    key: toHex(raw.key),
    discoveryKey: toHex(raw.discoveryKey),
    readSmall: (path, maxBytes, opts) =>
      whileReading(path, () =>
        opts?.older === false
          ? readNewestNow(path, { maxBytes, timeoutMs: opts.timeoutMs })
          : readSmallNow(path, maxBytes, opts),
      ),
    download: (path, opts) => whileReading(path, () => downloadNow(path, opts.timeoutMs)),
    readBytes: (path) =>
      whileReading(path, () => readWithoutLimit(path, { maxBytes: Number.POSITIVE_INFINITY })),
    async put(path, bytes, opts) {
      if (readOnly) readOnlyCopy();
      await wrapOpts.untilUnlocked();
      wrapOpts.onUsed?.();
      await raw.put(path, Buffer.from(bytes), opts?.metadata ? { metadata: opts.metadata } : {});
    },
    async has(path) {
      if (await hasFile(raw, path)) return true;
      // Behind the newest version the entry is readable only in the versions reads go through.
      for (const older of behind.values()) if (await hasFile(await older, path)) return true;
      // While a phone is connected the missing part can be on its way, and can delete the file.
      const isAlone = (live.core.peers?.length ?? 0) === 0;
      if (!isAlone && !openedOlder.has(path)) return false;
      const from = await withinOrThrow<any>(openFrom(path, { waitMs: 0 }), { ms: LOCAL_LOOKUP_MS });
      return from !== raw && (await hasFile(from, path));
    },
    wholeHere,
    async bytesHere(path) {
      const found = await findHere(path);
      if (found.kind !== "file") return 0;
      return countBytesHere(found.core, { blocks: found.span, byteLength: found.byteLength });
    },
    readRange: readRangeNow,
    writeStream(path, opts) {
      if (readOnly) readOnlyCopy();
      wrapOpts.onUsed?.();
      const writer = openDriveWriter(raw, {
        path,
        metadata: opts?.metadata,
        onDropped: wrapOpts.onCleared,
      });
      return {
        async write(chunk) {
          await wrapOpts.untilUnlocked();
          await writer.write(chunk);
        },
        async end() {
          await wrapOpts.untilUnlocked();
          await writer.end();
        },
        abort: () => writer.abort(),
      };
    },
    copyTo: (path, to, opts) => copyFile({ from: drive, to, path, timeoutMs: opts.timeoutMs }),
    async del(path) {
      if (readOnly) readOnlyCopy();
      await wrapOpts.untilUnlocked();
      await raw.del(path);
    },
    async clear(path) {
      if (readOnly) readOnlyCopy();
      await wrapOpts.untilUnlocked();
      // Only counts the bytes: the clear itself goes on when the lookup ran out of time.
      const wasHere = await hasFile(raw, path).catch(() => false);
      const node = wasHere ? await raw.entry(path) : undefined;
      await raw.clear(path);
      wrapOpts.onCleared?.(node?.value?.blob?.byteLength ?? 0);
    },
    async keepOnly(path): Promise<OpenResult<{ olderVersionsCleared: boolean }>> {
      if (readOnly) readOnlyCopy();
      const result = await keepPath(path);
      if (result[0] === null && !raw.core.writable && !growthWatched) {
        growthWatched = true;
        keepOnGrowth(path);
      }
      return result;
    },
    async clearDeleted(options: ClearDeletedOptions): Promise<OpenResult<ClearedDeleted>> {
      const { timeoutMs, keepsAll, beforeClear } = options;
      try {
        if (readOnly) throw new Error("read-only copy");
        if (raw.core.writable) throw new Error("this device writes the drive");
        if (raw.core.length === 0) throw new Error("the drive has not synced yet");
        const blobs: any = await withinOrThrow(raw.getBlobs(), { ms: timeoutMs });
        const end: number = blobs ? blobs.core.length : 0;
        const paths = new Set<string>();
        const ranges: Array<[number, number]> = [];
        const versionBefore: number = raw.version;
        for await (const e of eachWithin<any>(raw.list("/", { timeout: timeoutMs }), {
          ms: timeoutMs,
        })) {
          paths.add(e.key);
          const blob = e.value?.blob;
          if (blob) ranges.push([blob.blockOffset, blob.blockOffset + blob.blockLength]);
        }
        const version = raw.version === versionBefore ? versionBefore : undefined;
        const found: ClearedDeleted = { paths, version };
        if (keepsAll?.(paths)) return [null, { ...found, keptAll: true }];
        if (beforeClear && !(await beforeClear(paths))) {
          return [null, { ...found, isPostponed: true }];
        }
        if (blobs) {
          ranges.sort((x, y) => x[0] - y[0]);
          const cleared = await clearingBlobs(timeoutMs, async () => {
            // Only now: a read this waited for can have asked as it gave up.
            versions.forgetBytesBut(new Set(ranges.map(([from]) => from)));
            let at = 0;
            let bytes = 0;
            const clearGap = async (to: number) => {
              bytes += await localBytes(blobs.core, { from: at, to });
              await blobs.core.clear(at, to);
            };
            for (const [from, to] of ranges) {
              if (from > at) await clearGap(Math.min(from, end));
              at = Math.max(at, to);
            }
            if (at < end) await clearGap(end);
            return bytes;
          });
          wrapOpts.onCleared?.(cleared);
        }
        return [null, found];
      } catch (e: unknown) {
        return [e instanceof Error ? e : new Error(String(e)), null];
      }
    },
    async clearWhenIdle(path, { timeoutMs }) {
      await wrapOpts.untilUnlocked();
      const cleared = await uses.alone(path, { timeoutMs, work: () => clearFile(path) });
      return cleared.kind === "done" ? "cleared" : "busy";
    },
    async sentWithin(path, ms) {
      const file = await findOrThrow(path);
      return file !== undefined && sent.receivers(file.span, ms).size > 0;
    },
    async heldByPeer(path, { timeoutMs }) {
      const file = await findHere(path);
      if (file.kind !== "file") return "unknown";
      return findHolder({ index: raw.core, files: file.core }, { span: file.span, timeoutMs });
    },
    async clearEveryVersion(ids, { timeoutMs }): Promise<OpenResult<{ cleared: number }>> {
      try {
        const version: number = raw.version;
        const pending = ids.filter((id) => (clearedAt.get(id) ?? 0) < version);
        if (pending.length === 0) return [null, { cleared: 0 }];
        const blobs: any = await withinOrThrow(raw.getBlobs(), { ms: timeoutMs });
        const { files, complete } = await everyFile({ version, timeoutMs });
        // Without its missing blocks the walk still clears what it found; the next call looks for the rest.
        function markDone() {
          if (complete) for (const id of pending) clearedAt.set(id, version);
        }
        if (!blobs) {
          markDone();
          return [null, { cleared: 0 }];
        }
        const found = files.filter((file) => namesId(file.path, { ids: pending }));
        /** Ranges a live entry of another id still uses stay: the same bytes can be added under two ids. */
        const latest = new Map(files.map((file) => [file.path, file.range]));
        const live: Array<[number, number]> = [];
        for (const [filePath, range] of latest) {
          if (range && !namesId(filePath, { ids: pending })) live.push(range);
        }
        const pieces: Array<[number, number]> = [];
        for (const { range } of found) if (range) pieces.push(...outside(range, live));
        const cleared = await clearingBlobs(timeoutMs, async () => {
          let bytes = 0;
          for (const [a, b] of pieces) {
            bytes += await localBytes(blobs.core, { from: a, to: b });
            await blobs.core.clear(a, b);
          }
          return bytes;
        });
        markDone();
        wrapOpts.onCleared?.(cleared);
        return [null, { cleared }];
      } catch (e: unknown) {
        return [e instanceof Error ? e : new Error(String(e)), null];
      }
    },
    async deletedSince(version, { dir, timeoutMs }) {
      const { files } = await everyFile({ from: version, version: raw.version, timeoutMs });
      const deletes = files.filter(({ path, range }) => !range && path.startsWith(`${dir}/`));
      const deleted: DeletedEntry[] = [];
      for (const { path, before } of deletes) {
        const old = raw.checkout(before);
        try {
          await old.ready();
          const entry = await withinOrThrow<any>(old.entry(path), { ms: timeoutMs });
          if (entry) deleted.push({ ...toDriveEntry(entry), version: before });
        } finally {
          await old.close().catch(() => {});
        }
      }
      return deleted;
    },
    async *list(dir, opts): AsyncGenerator<DriveEntry> {
      const isLocal = opts?.wait === false;
      const from = await listFrom(dir, opts);
      if (isLocal || from !== raw) showFrom(from);
      const entries = from.list(dir, isLocal ? { wait: false } : {});
      try {
        for await (const e of isLocal
          ? eachWithin<any>(entries, { ms: LOCAL_LOOKUP_MS })
          : entries) {
          yield toDriveEntry(e);
        }
      } finally {
        // Another list went through a newer version meanwhile.
        if (from !== raw && from !== lastListed) forgetEntries(from);
      }
    },
    async fetchIndex({ timeoutMs, onMore }) {
      const { core } = live;
      const end = indexEnd();
      if (core.contiguousLength >= end) return "nothing";
      // In order: a version can be listed once all before it is here, and in random order that is only at the end.
      const range = core.download({ start: core.contiguousLength, end, linear: true });
      let timer: ReturnType<typeof setTimeout> | undefined;
      let hearBlock = () => {};
      const timedOut = new Promise<"timedOut">((resolve) => {
        function startTime(): void {
          clearTimeout(timer);
          timer = setTimeout(() => resolve("timedOut"), timeoutMs);
        }
        startTime();
        hearBlock = () => {
          startTime();
          if (onMore?.() === false) resolve("timedOut");
        };
      });
      if (onMore) core.on("download", hearBlock);
      try {
        return await Promise.race([range.done().then(() => "fetched" as const), timedOut]);
      } finally {
        core.off("download", hearBlock);
        clearTimeout(timer);
        range.destroy();
      }
    },
    createReadStream(path) {
      late.wanted(path);
      const stream = lastListed.createReadStream(path);
      stream.on("close", uses.enter(path));
      return stream;
    },
    /**
     * Hyperdrive emits no "update": its index core emits "append" (and "truncate" when a writer forks). An
     * `openAt` copy never grows, but parts of it can still come.
     */
    onChange(cb) {
      const { core } = live;
      function onPeer(): void {
        if (behind.size > 0 && core.contiguousLength < indexEnd()) cb();
      }
      const growth = readOnly ? [] : ["append", "truncate"];
      for (const event of growth) core.on(event, cb);
      core.on("peer-add", onPeer);
      lateListeners.add(cb);
      return () => {
        for (const event of growth) core.removeListener(event, cb);
        core.removeListener("peer-add", onPeer);
        lateListeners.delete(cb);
      };
    },
    version() {
      return raw.version;
    },
    async writtenAt(path) {
      const node: any = await withinOrThrow(raw.entry(path, { wait: false }), {
        ms: LOCAL_LOOKUP_MS,
      });
      return node ? node.seq + 1 : undefined;
    },
    stats() {
      return { length: raw.core.length, peers: raw.core.peers?.length ?? 0 };
    },
    async update() {
      await raw.update();
    },
    async updateFrom(peerKey, { timeoutMs }) {
      const until = Date.now() + timeoutMs;
      const before = bytesReadFrom(raw, peerKey);
      // A connection starts to share its drives a moment after it opens. One that was cut off stays open for a
      // while and is silent: both sides of a live one send something every 5 s, and it arrives in order.
      while (!hasReadSince(raw, { peerKey, before })) {
        if (raw.closing || Date.now() >= until) return false;
        await sleep(SHARED_POLL_MS);
      }
      const updating = raw.update({ wait: true }).then(
        () => true,
        () => false,
      );
      return Promise.race([updating, sleep(Math.max(0, until - Date.now())).then(() => false)]);
    },
  };
  return { drive, closeReads };
}

const SHARED_POLL_MS = 50;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface PeerStream {
  rawBytesRead: number;
}

/** The connections to that phone that share this drive now, with what has arrived on each. */
function bytesReadFrom(raw: any, peerKey: string): Map<PeerStream, number> {
  const peers: { remotePublicKey?: Uint8Array; stream: PeerStream }[] = raw.core.peers ?? [];
  const theirs = peers.filter(
    ({ remotePublicKey }) => remotePublicKey && toHex(remotePublicKey) === peerKey,
  );
  return new Map(theirs.map(({ stream }) => [stream, stream.rawBytesRead]));
}

interface ReadSinceOptions {
  peerKey: string;
  before: ReadonlyMap<PeerStream, number>;
}

/** Whether a connection to that phone that shares this drive is new, or something arrived on it since. */
function hasReadSince(raw: any, options: ReadSinceOptions): boolean {
  const now = bytesReadFrom(raw, options.peerKey);
  return [...now].some(([stream, read]) => read > (options.before.get(stream) ?? 0));
}

export interface HyperDriveStoreOptions {
  /** Free bytes on the disk that holds the store. Without it, or undefined, `giveSpaceBack` copies nothing. */
  freeBytes?: () => number | undefined;
}

export function createHyperDriveStore(
  dir: string,
  log: P2pLog = () => {},
  options: HyperDriveStoreOptions = {},
): HyperDriveStore {
  const corestore = new Corestore(dir);
  keepUsedCoresOpen(corestore);
  keepProofs(corestore);
  let locked: StoreLockedError | undefined;
  let isClosing = false;
  /** By drive key. */
  const activities = new Map<string, FileActivity>();
  const compactor = createIdleCompactor({
    compact: () => compact(),
    minBytes: COMPACT_MIN_BYTES,
    idleMs: COMPACT_IDLE_MS,
    onDone: ({ ms, clearedBytes, error }) => {
      if (error) log("error", { where: "store.compact", err: errText(error) });
      else log("store.compacted", { ms, clearedBytes });
    },
  });
  /** The one cache: every open, own or remote, goes through the drive's key. A second Hyperdrive on a held core waits forever. */
  const byKey = new Map<string, Promise<Entry>>();
  let fileBytesListener: ((arrival: FileBytes) => void) | undefined;
  let blockSentListener: ((block: SentBlock) => void) | undefined;
  const placedCores = createPlacedCores();
  /** Nothing opens, and no peer is answered, before it is known which files on the disk are whose. */
  const started = corestore.ready().then(() => placedCores.placeStored(corestore.storage));
  // Whoever waits for it hears why it failed.
  started.catch(() => {});

  /** Tries a locked store again before it refuses: with room on the disk the engine can recover by itself. */
  async function untilUnlocked(): Promise<void> {
    const lock = locked;
    if (!lock) return;
    const [refused] = await settled(tryWrite());
    if (refused) throw lock;
    if (locked === lock) log("store.unlocked", {});
    locked = undefined;
  }

  /** A write that changes nothing. */
  function tryWrite(): Promise<unknown> {
    return corestore.storage.db.delete(Buffer.from("no such key"));
  }

  function activityOf(key: string): FileActivity {
    const known = activities.get(key);
    if (known) return known;
    const activity = { uses: createPathUses(), sent: createSentLog(), late: createLateBlocks() };
    activities.set(key, activity);
    return activity;
  }

  /**
   * After a write error in a compaction the engine can refuse every write, at times until the store is opened
   * again. Every drive and connection hangs on the open store, so only a start of the app does that.
   */
  async function compact(options?: CompactOptions): Promise<void> {
    await untilUnlocked();
    try {
      await corestore.storage.compact(options);
    } catch (error: unknown) {
      if (await takesWrites()) throw error;
      locked = new StoreLockedError({ cause: error });
      log("error", { where: "store.locked", err: errText(error) });
      throw locked;
    }
  }

  /** Tries a few times: some errors are over at once. */
  async function takesWrites(): Promise<boolean> {
    for (let attempt = 1; attempt <= WRITE_TRIES; attempt++) {
      const [refused] = await settled(tryWrite());
      if (!refused) return true;
      if (attempt < WRITE_TRIES) await sleep(WRITE_RETRY_MS);
    }
    return false;
  }

  async function storeSizes(): Promise<{ heldBytes: number; keptBytes: number }> {
    const names = ["live-blob-file-size", "live-blob-file-garbage-size", "total-sst-files-size"];
    const [files = 0, deleted = 0, index = 0] = await Promise.all(
      names.map(async (name) => Number(await corestore.storage.db.getProperty(`rocksdb.${name}`))),
    );
    return { heldBytes: files + index, keptBytes: files - deleted + index };
  }

  async function giveSpaceBack(): Promise<"given" | "owed"> {
    await started;
    const startedAt = Date.now();
    const [error, result] = await settled(
      compactor.run(() =>
        returnSpace({
          compact,
          sizes: storeSizes,
          freeBytes: options.freeBytes ?? (() => undefined),
          isClosing: () => isClosing,
        }),
      ),
    );
    if (error instanceof StoreLockedError) throw error;
    if (error) log("error", { where: "store.space", err: errText(error) });
    else log("store.space", { ms: Date.now() - startedAt, result });
    return result ?? "owed";
  }

  async function closeEntry(entry: Entry): Promise<void> {
    byKey.delete(entry.drive.key);
    await entry.closeReads().catch(() => {});
    await entry.raw.close().catch((e: unknown) => {
      log("error", { where: "drive.close", drive: short(entry.drive.key), err: errText(e) });
    });
  }

  async function acquire(key: string, options: AcquireOptions): Promise<OpenResult<Drive>> {
    let pending = byKey.get(key);
    if (!pending) {
      pending = options.make();
      byKey.set(key, pending);
      pending.catch(() => byKey.delete(key));
    }
    const [err, entry] = await settled(pending);
    if (err) return [err, null];
    if (entry.albumKey !== options.albumKey) {
      return [new Error(`drive ${short(key)} is open with another album key`), null];
    }
    entry.refs++;
    return [null, entry.drive];
  }

  /** Hyperdrive.getDriveKey opens an exclusive session, which waits forever on a drive that is already open; a plain session reads the same key. */
  async function driveKey(store: any): Promise<string> {
    const core = store.get({ name: "db" });
    try {
      await core.ready();
      return toHex(core.key);
    } finally {
      await core.close();
    }
  }

  /** Copies at a version: the checkout to close and the live drive whose ref it holds. */
  const copies = new Map<Drive, { raw: any; live: Drive; closeReads(): Promise<void> }>();

  function open(key: string, options: OpenOptions): Promise<OpenResult<Drive>> {
    const keyError = albumKeyError(options.albumKey);
    if (keyError) return Promise.resolve([keyError, null]);
    return acquire(key, {
      albumKey: options.albumKey && toHex(options.albumKey),
      make: () => openRemote(key, { timeoutMs: options.timeoutMs, albumKey: options.albumKey }),
    });
  }

  async function release(drive: Drive): Promise<void> {
    const copy = copies.get(drive);
    if (copy) {
      copies.delete(drive);
      await copy.closeReads().catch(() => {});
      await copy.raw.close().catch((e: unknown) => {
        log("error", { where: "drive.close", drive: short(drive.key), err: errText(e) });
      });
      await release(copy.live);
      return;
    }
    const entry = await byKey.get(drive.key);
    if (!entry || entry.drive !== drive) return;
    entry.refs--;
    if (entry.refs <= 0) await closeEntry(entry);
  }

  function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function openAt(key: string, options: OpenAtOptions): Promise<OpenResult<Drive>> {
    const { version } = options;
    const deadline = Date.now() + options.timeoutMs;
    const [err, live] = await open(key, options);
    if (err || !live) return [err ?? new Error("open returned no drive"), null];
    const raw = (await byKey.get(key))?.raw;
    if (!raw) return [new Error(`drive ${short(key)} was closed while opening a copy`), null];
    while (raw.core.length < version) {
      const left = deadline - Date.now();
      if (left <= 0) {
        await release(live);
        return [new Error(`drive ${short(key)} did not reach version ${version}`), null];
      }
      await Promise.race([raw.update().catch(() => {}), sleep(Math.min(left, 200))]);
      if (raw.core.length < version) await sleep(50);
    }
    const checkout = raw.checkout(version);
    try {
      await checkout.ready();
    } catch (e: unknown) {
      await checkout.close().catch(() => {});
      await release(live);
      return [e instanceof Error ? e : new Error(String(e)), null];
    }
    const { drive: copy, closeReads } = wrap(checkout, {
      copyOf: raw,
      activity: activityOf(key),
      untilUnlocked,
      onCleared: (bytes) => compactor.cleared(bytes),
      onFileBytes: (arrival) => fileBytesListener?.(arrival),
    });
    copies.set(copy, { raw: checkout, live, closeReads });
    return [null, copy];
  }

  function track(raw: any, options: TrackOptions): Entry {
    // Here and not in `wrap`: a copy at a version shares the cores, and each block would count twice.
    hearSentBlocks(raw, { onSent: (block) => blockSentListener?.(block) });
    const { drive, closeReads } = wrap(raw, {
      activity: activityOf(toHex(raw.key)),
      untilUnlocked,
      onCleared: (bytes) => compactor.cleared(bytes),
      onUsed: () => compactor.used(),
      onFileBytes: (arrival) => fileBytesListener?.(arrival),
    });
    return { raw, drive, refs: 0, albumKey: options.albumKey, closeReads };
  }

  /** The identity drive's secret signing key as a value. Every key pair this store derives starts from it. */
  async function identitySecretKey(openOwn: () => Promise<Drive>): Promise<OpenResult<Buffer>> {
    const [openErr, drive] = await settled(openOwn());
    if (openErr) return [openErr, null];
    const [readErr, secret] = await settled(secretOf(drive));
    await release(drive).catch(() => {});
    if (readErr) return [readErr, null];
    return secret ? [null, secret] : [new Error("identity drive has no secret key"), null];
  }

  async function secretOf(drive: Drive): Promise<Buffer | undefined> {
    const raw = (await byKey.get(drive.key))?.raw;
    await raw.ready();
    return raw.core.keyPair?.secretKey;
  }

  /** Purges deleting each core now, by discovery key (hex): a count, so overlapping purges of one drive keep the mark until the last ends. */
  const purging = new Map<string, number>();
  /** Asks that are opening a core now, by its discovery key (hex). */
  const askingOpen = new Map<string, Set<Promise<void>>>();

  function holdAsks(conn: { destroy(): void }): { answer(): void } {
    let answer = () => {};
    let held = 0;
    let isAnswered = false;
    const answered = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const stream = Hypercore.createProtocolStream(conn, {
      ondiscoverykey: async (discoveryKey: Uint8Array) => {
        if (!isAnswered && ++held > MAX_HELD_ASKS) {
          if (held === MAX_HELD_ASKS + 1) log("asks.flood", { held: MAX_HELD_ASKS });
          return conn.destroy();
        }
        await answered;
        await answerAsk(stream, discoveryKey);
      },
    });
    return {
      answer() {
        isAnswered = true;
        answer();
      },
    };
  }

  /**
   * Every ask ends here, held or not. Corestore's own handler would open a core that is being deleted,
   * so `replicate` puts this one in its place.
   */
  async function answerAsk(stream: AskStream, discoveryKey: Uint8Array): Promise<void> {
    const key = toHex(discoveryKey);
    // A purge is deleting this core: opening it now would race the delete.
    if (purging.has(key)) return;
    const opening = openForAsk(stream, discoveryKey);
    const inFlight = askingOpen.get(key) ?? new Set<Promise<void>>();
    askingOpen.set(key, inFlight);
    inFlight.add(opening);
    try {
      await opening;
    } finally {
      inFlight.delete(opening);
      if (inFlight.size === 0) askingOpen.delete(key);
    }
  }

  /** `replicate` offers only open cores: a stored one that the peer asks for is opened here. */
  async function openForAsk(stream: AskStream, discoveryKey: Uint8Array): Promise<void> {
    if (corestore.closing) return;
    const core: any = corestore.get({ discoveryKey: Buffer.from(discoveryKey), active: false });
    const [missing] = await settled<void>(core.ready());
    if (missing) return;
    // Given the stream and not its muxer, hypercore skips a core that an ask just before this one attached.
    core.replicate(stream.noiseStream);
    // The channel opens a tick later, and holds the core open from then on.
    await sleep(0);
    await core.close();
  }

  /** Discovery keys (hex) of the cores a drive is made of, as far as they are open. */
  function driveDiscoveryKeys(raw: DriveCores): string[] {
    const found: string[] = [];
    for (const key of [raw.discoveryKey, raw.blobs?.core?.discoveryKey]) {
      if (key !== undefined) found.push(toHex(key));
    }
    return found;
  }

  /** Purges a drive with its cores marked: no ask opens them meanwhile, and asks already opening them settle first. */
  async function purgeMarked(raw: DriveCores): Promise<void> {
    const marked = new Set<string>();
    try {
      let unmarked = driveDiscoveryKeys(raw);
      while (unmarked.length > 0) {
        const inFlight: Promise<void>[] = [];
        for (const key of unmarked) {
          marked.add(key);
          purging.set(key, (purging.get(key) ?? 0) + 1);
          inFlight.push(...(askingOpen.get(key) ?? []));
        }
        await Promise.allSettled(inFlight);
        // The blob core opens once the drive's header arrives, which may be during that wait.
        unmarked = driveDiscoveryKeys(raw).filter((key) => !marked.has(key));
      }
      // A closing drive takes no blob core any more, so `purge` deletes only marked ones.
      await raw.close();
      await raw.purge();
    } finally {
      for (const key of marked) {
        const left = (purging.get(key) ?? 1) - 1;
        if (left > 0) purging.set(key, left);
        else purging.delete(key);
      }
    }
  }

  /** The x25519 pair for sealed messages, derived from the identity key pair. */
  async function boxPair(
    openOwn: () => Promise<Drive>,
  ): Promise<OpenResult<{ publicKey: Uint8Array; secretKey: Uint8Array }>> {
    const [err, secret] = await identitySecretKey(openOwn);
    if (err) return [err, null];
    return [null, crypto.encryptionKeyPair(crypto.hash([Buffer.from("justus-box/v1"), secret]))];
  }

  /** The X-Wing pair for album keys: its 32-byte seed is derived from the identity key pair. */
  async function xwingPair(openOwn: () => Promise<Drive>): Promise<OpenResult<XwingKeyPair>> {
    const [err, secret] = await identitySecretKey(openOwn);
    if (err) return [err, null];
    const seed = crypto.hash([Buffer.from("justus-xwing/v1"), secret]);
    return toOpenResult(xwingKeyPair(seed));
  }

  return {
    replicate(conn, mayOffer) {
      if (mayOffer) refuseCores(conn, { mayOffer, log });
      const stream = corestore.replicate(conn as never);
      // A connection has one handler for asks, and the last one set counts.
      return Hypercore.createProtocolStream(stream, {
        ondiscoverykey: (discoveryKey: Uint8Array) => answerAsk(stream, discoveryKey),
      });
    },
    holdAsks,
    onFileBytes(listener) {
      fileBytesListener = listener;
    },
    onBlockSent(listener) {
      blockSentListener = listener;
    },
    ready: () => started,
    discoveryKeyOf: (key) => toHex(Hypercore.discoveryKey(Buffer.from(key, "hex"))),
    driveOfCore: placedCores.driveOfCore,
    drivesUnder: (albumKey) => storedDrivesUnder(corestore, { albumKey }),
    onDrivePlaced: placedCores.onDrivePlaced,
    async keyOf(namespace: string): Promise<string> {
      await started;
      return driveKey(namespace ? corestore.namespace(namespace) : corestore);
    },
    async openOwn(namespace, options?: OpenOwnOptions) {
      const keyError = albumKeyError(options?.albumKey);
      if (keyError) throw keyError;
      await started;
      const store = namespace ? corestore.namespace(namespace) : corestore;
      const key = await driveKey(store);
      const albumKey = options?.albumKey && toHex(options.albumKey);
      const [err, drive] = await acquire(key, { albumKey, make: () => makeOwn() });
      if (err) throw err;
      return drive;

      /** Closing a Hyperdrive closes the store it was built on: give it a session of its own, never the root. */
      async function makeOwn(): Promise<Entry> {
        const ownStore = namespace ? store : store.session();
        const raw = placedCores.openDrive(ownStore, {
          key,
          isOwn: true,
          albumKey: options?.albumKey,
        });
        const [readyErr] = await settled(raw.ready());
        if (readyErr) {
          // Hyperdrive's own close does nothing after a failed open: its index core stays locked, and the next open of this drive waits forever.
          await raw.db.close().catch(() => {});
          await ownStore.close().catch(() => {});
          throw readyErr;
        }
        await sweepOpenWrite(raw).then(
          (blocks) => compactor.cleared(blocks * BLOCK_BYTES),
          (e: unknown) => {
            log("error", { where: "drive.sweep", drive: short(toHex(raw.key)), err: errText(e) });
          },
        );
        return track(raw, { albumKey });
      }
    },
    async signAsIdentity(message): Promise<OpenResult<IdentitySignature>> {
      let drive: Drive | undefined;
      try {
        drive = await this.openOwn();
        const raw = (await byKey.get(drive.key))?.raw;
        await raw.ready();
        const kp = raw.core.keyPair;
        if (!kp?.secretKey) return [new Error("identity drive has no secret key"), null];
        const sig = crypto.sign(Buffer.from(message), kp.secretKey);
        return [null, { publicKey: toHex(kp.publicKey), signature: toHex(sig) }];
      } catch (e: unknown) {
        return [e instanceof Error ? e : new Error(String(e)), null];
      } finally {
        if (drive) await release(drive).catch(() => {});
      }
    },
    async boxPublicKey(): Promise<OpenResult<string>> {
      const [err, box] = await boxPair(() => this.openOwn());
      return err ? [err, null] : [null, toHex(box.publicKey)];
    },
    sealFor(boxPublicKey, message): OpenResult<string> {
      if (!HEX64.test(boxPublicKey)) return [new Error("box key is not 64 hex"), null];
      try {
        const sealed = crypto.encrypt(Buffer.from(message), Buffer.from(boxPublicKey, "hex"));
        return [null, toHex(sealed)];
      } catch (e: unknown) {
        return [e instanceof Error ? e : new Error(String(e)), null];
      }
    },
    async openSealed(sealed): Promise<OpenResult<Uint8Array>> {
      if (!/^(?:[0-9a-f]{2})+$/i.test(sealed)) return [new Error("sealed text is not hex"), null];
      const [err, box] = await boxPair(() => this.openOwn());
      if (err) return [err, null];
      try {
        const opened = crypto.decrypt(Buffer.from(sealed, "hex"), box);
        if (!opened) return [new Error("not sealed to this phone"), null];
        return [null, new Uint8Array(opened)];
      } catch (e: unknown) {
        return [e instanceof Error ? e : new Error(String(e)), null];
      }
    },
    async xwingPublicKey(): Promise<OpenResult<string>> {
      const [err, pair] = await xwingPair(() => this.openOwn());
      return err ? [err, null] : [null, toHex(pair.publicKey)];
    },
    newAlbumKey(): OpenResult<{ id: string; key: string }> {
      try {
        const key = crypto.randomBytes(32);
        const id = crypto.hash([Buffer.from("justus-albumkey-id/v1"), key]).subarray(0, 8);
        return [null, { id: toHex(id), key: toHex(key) }];
      } catch (thrown: unknown) {
        return [thrown instanceof Error ? thrown : new Error(String(thrown)), null];
      }
    },
    xwingSealFor(publicKey: string, options: XwingSealForOptions): OpenResult<string> {
      if (!HEX_XWING_PUBLIC_KEY.test(publicKey)) {
        return [new Error("x-wing key is not 2432 hex"), null];
      }
      try {
        const sealed = xwingSeal(Buffer.from(publicKey, "hex"), {
          plain: options.plain,
          associatedData: options.associatedData,
          random: (length) => new Uint8Array(crypto.randomBytes(length)),
        });
        if (Either.isLeft(sealed)) return [sealed[0], null];
        return [null, toHex(sealed[1])];
      } catch (thrown: unknown) {
        return [thrown instanceof Error ? thrown : new Error(String(thrown)), null];
      }
    },
    async xwingOpen(sealed: string, options: XwingOpenOptions): Promise<OpenResult<Uint8Array>> {
      if (!/^(?:[0-9a-f]{2})+$/i.test(sealed)) return [new Error("sealed text is not hex"), null];
      const [err, pair] = await xwingPair(() => this.openOwn());
      if (err) return [err, null];
      try {
        return toOpenResult(
          xwingOpen(pair.secretKey, {
            sealed: Buffer.from(sealed, "hex"),
            associatedData: options.associatedData,
          }),
        );
      } catch (thrown: unknown) {
        return [thrown instanceof Error ? thrown : new Error(String(thrown)), null];
      }
    },
    verifyIdentity: (proof) => verifyIdentityProof(proof),
    // One drive has one name here, however a list from another phone writes its key.
    open: (key, options) => open(key.toLowerCase(), options),
    openAt: (key, version, options) => openAt(key.toLowerCase(), { ...options, version }),
    giveSpaceBack,
    async isLocked() {
      const [refused] = await settled(untilUnlocked());
      return refused !== null;
    },
    release,
    async purge(key, options = {}) {
      const pending = byKey.get(key);
      const entry = pending ? await pending.catch(() => undefined) : undefined;
      if (entry) {
        byKey.delete(key);
        entry.refs = 0;
        const bytes = entry.raw.blobs?.core.byteLength ?? 0;
        await purgeMarked(entry.raw);
        compactor.cleared(bytes);
        return;
      }
      const raw = new Hyperdrive(corestore.session(), Buffer.from(key, "hex"), {
        encryptionKey: options.albumKey,
      });
      try {
        await raw.ready();
        await purgeMarked(raw);
      } finally {
        await raw.close().catch(() => {});
      }
    },
    async close() {
      isClosing = true;
      const entries = await Promise.all(
        Array.from(byKey.values(), (p) => p.catch(() => undefined)),
      );
      for (const entry of entries) if (entry) await closeEntry(entry);
      await compactor.close();
      await corestore.close();
    },
  };

  async function openRemote(key: string, options: OpenRemoteOptions): Promise<Entry> {
    const session = corestore.session();
    const raw = placedCores.openDrive(session, {
      key,
      isOwn: false,
      albumKey: options.albumKey,
    });
    const startedAt = Date.now();
    log("drive.open.start", { drive: short(key), topic: short(raw.discoveryKey) });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(
        () => reject(new Error("timeout opening remote drive")),
        options.timeoutMs,
      );
    });
    const [err] = await settled(Promise.race([raw.ready(), timeout]));
    clearTimeout(timer);
    if (err) {
      log("drive.open.timeout", {
        drive: short(key),
        ms: Date.now() - startedAt,
        err: errText(err),
      });
      /** A Hyperdrive holds its core exclusively: an abandoned one would make every later open of this key wait forever. */
      await raw.close().catch(() => {});
      // After an open that failed, instead of taking too long, Hyperdrive's own close does nothing.
      await raw.db.close().catch(() => {});
      await session.close().catch(() => {});
      throw err;
    }
    log("drive.open.ready", {
      drive: short(key),
      ms: Date.now() - startedAt,
      peers: raw.core?.peers?.length,
    });
    return track(raw, { albumKey: options.albumKey && toHex(options.albumKey) });
  }
}

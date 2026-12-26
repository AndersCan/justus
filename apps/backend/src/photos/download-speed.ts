import type { DownloadSpeed } from "@justus/core";
import type { FileBytes } from "../ports/drive-store";
import { isLocalAddress } from "./local-address";

/** How often a live run is checked and a speed may be sent: at most one send per album per second. */
const TICK_MS = 1000;
/** A run ends after this much silence, long enough to bridge a short stall. */
const IDLE_END_MS = 2500;
/** Bytes are grouped into buckets this wide, so 2000 adds a second stay cheap. */
const BUCKET_MS = 250;
/** A run shows a speed from this many bytes on: a few small photos are too short to measure. */
const MIN_LIVE_BYTES = 5_000_000;
/** The live speed averages over this trailing window. */
const WINDOW_MS = 3000;
/**
 * The longest wait between two blocks that counts as transfer. A longer one is mostly the other phone having
 * nothing to send yet, and would make a fast connection look slow. With blocks of 64 KiB this is exact from
 * about 0.3 MB/s up; the web shows no speed below 0.4 MB/s.
 */
const MAX_GAP_MS = 200;
/** No speed divides by less than this, so a short burst cannot report a huge rate. */
const MIN_TRANSFER_MS = 250;

/** The album a file belongs to, and the member who sent it when known. */
export type SpeedSource = { folderId: string; memberKey?: string };
export type DownloadSpeedDeps = {
  /** undefined: not an album's file, not counted. */
  sourceOf(arrival: { driveKey: string; peerKey: string }): SpeedSource | undefined;
  /** False when this phone is on mobile data. */
  mayBeLocal(): boolean;
  onSpeed(speed: DownloadSpeed): void;
  now(): number;
  /** Runs `task` once after `delayMs`; returns the cancel. */
  schedule(task: () => void, delayMs: number): () => void;
};
export type DownloadSpeedMeter = { add(arrival: FileBytes): void; stop(): void };

type Bucket = {
  bucketAt: number;
  peerKey: string;
  isLocal: boolean;
  bytes: number;
  transferMs: number;
};
type Run = {
  /** Time spent transferring: the waits between blocks, each up to MAX_GAP_MS. */
  transferMs: number;
  lastAt: number;
  totalBytes: number;
  /** The last arrival the last live speed covers; undefined until one is sent. */
  sentUpTo: number | undefined;
  allLocal: boolean;
  bytesByPeer: Map<string, number>;
  /** Who a phone belongs to, by its connection key. Often learned a moment after its first bytes. */
  memberOf: Map<string, string>;
  buckets: Map<string, Bucket>;
  cancel: () => void;
};
interface StartRunOptions {
  now: number;
}

/** Measures download speed per album from arriving bytes and reports live and done speeds. */
export function createDownloadSpeed(deps: DownloadSpeedDeps): DownloadSpeedMeter {
  const runs = new Map<string, Run>();
  // Cleared on every tick: a file's album is looked up once per tick, not once per chunk.
  // A drive with no album is asked again: just after joining, its album may not be set up yet.
  const sourceCache = new Map<string, SpeedSource>();
  let stopped = false;

  function sourceFor(arrival: FileBytes): SpeedSource | undefined {
    const cacheKey = `${arrival.driveKey}\n${arrival.peerKey}`;
    const known = sourceCache.get(cacheKey);
    if (known) return known;
    const source = deps.sourceOf(arrival);
    if (source) sourceCache.set(cacheKey, source);
    return source;
  }

  function startRun(folderId: string, options: StartRunOptions): Run {
    const run: Run = {
      transferMs: 0,
      lastAt: options.now,
      totalBytes: 0,
      sentUpTo: undefined,
      allLocal: true,
      bytesByPeer: new Map(),
      memberOf: new Map(),
      buckets: new Map(),
      cancel: () => {},
    };
    run.cancel = deps.schedule(() => tick(folderId), TICK_MS);
    runs.set(folderId, run);
    return run;
  }

  function add(arrival: FileBytes): void {
    if (stopped) return;
    const source = sourceFor(arrival);
    if (!source) return;
    const now = deps.now();
    const run = runs.get(source.folderId) ?? startRun(source.folderId, { now });
    const { peerKey, host } = arrival;
    const isLocal = host !== undefined && isLocalAddress(host);
    if (source.memberKey !== undefined) run.memberOf.set(peerKey, source.memberKey);
    // The phone's clock was set back: what the window holds is now in the future.
    if (now < run.lastAt) run.buckets.clear();
    const transferMs = Math.min(MAX_GAP_MS, Math.max(0, now - run.lastAt));
    run.transferMs += transferMs;
    run.lastAt = now;
    run.totalBytes += arrival.bytes;
    addTo(run.bytesByPeer, { peerKey, bytes: arrival.bytes });
    if (!isLocal) run.allLocal = false;
    const bucketAt = Math.floor(now / BUCKET_MS) * BUCKET_MS;
    const bucketKey = `${bucketAt}\n${peerKey}\n${isLocal}`;
    const bucket = run.buckets.get(bucketKey);
    if (bucket) {
      bucket.bytes += arrival.bytes;
      bucket.transferMs += transferMs;
    } else {
      run.buckets.set(bucketKey, { bucketAt, peerKey, isLocal, bytes: arrival.bytes, transferMs });
    }
  }

  function tick(folderId: string): void {
    const run = runs.get(folderId);
    if (!run || stopped) return;
    sourceCache.clear();
    const now = deps.now();
    for (const [key, bucket] of run.buckets) {
      if (bucket.bucketAt < run.lastAt - WINDOW_MS) run.buckets.delete(key);
    }
    if (now - run.lastAt >= IDLE_END_MS) {
      runs.delete(folderId);
      if (run.sentUpTo !== undefined) {
        deps.onSpeed({
          folderId,
          bytesPerSecond: speedOf({ bytes: run.totalBytes, transferMs: run.transferMs }),
          from: rankedSenders(run.bytesByPeer, run.memberOf),
          isLocal: deps.mayBeLocal() && run.allLocal,
          isDone: true,
        });
      }
      return;
    }
    // Nothing new since the last send: the number stays, so the end of a run does not look like a slow one.
    if (run.totalBytes >= MIN_LIVE_BYTES && run.sentUpTo !== run.lastAt) sendLive(folderId, run);
    run.cancel = deps.schedule(() => tick(folderId), TICK_MS);
  }

  /** The window ends at the last arrival, not now. */
  function sendLive(folderId: string, run: Run): void {
    const windowByPeer = new Map<string, number>();
    let windowBytes = 0;
    let windowMs = 0;
    let allLocal = true;
    for (const bucket of run.buckets.values()) {
      windowBytes += bucket.bytes;
      windowMs += bucket.transferMs;
      if (!bucket.isLocal) allLocal = false;
      addTo(windowByPeer, bucket);
    }
    run.sentUpTo = run.lastAt;
    deps.onSpeed({
      folderId,
      bytesPerSecond: speedOf({ bytes: windowBytes, transferMs: windowMs }),
      from: rankedSenders(windowByPeer, run.memberOf),
      isLocal: deps.mayBeLocal() && allLocal,
      isDone: false,
    });
  }

  return {
    add,
    stop() {
      stopped = true;
      for (const run of runs.values()) run.cancel();
      runs.clear();
      sourceCache.clear();
    },
  };
}

function speedOf(part: { bytes: number; transferMs: number }): number {
  return Math.round((part.bytes * 1000) / Math.max(MIN_TRANSFER_MS, part.transferMs));
}

function addTo(bytesByPeer: Map<string, number>, part: { peerKey: string; bytes: number }): void {
  bytesByPeer.set(part.peerKey, (bytesByPeer.get(part.peerKey) ?? 0) + part.bytes);
}

/** Most bytes first: the member key of each phone, or its connection key while its member is not known. */
function rankedSenders(
  bytesByPeer: Map<string, number>,
  memberOf: ReadonlyMap<string, string>,
): string[] {
  return [...bytesByPeer]
    .sort(([, first], [, second]) => second - first)
    .map(([peerKey]) => memberOf.get(peerKey) ?? peerKey);
}

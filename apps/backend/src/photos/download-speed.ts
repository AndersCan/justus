import type { DownloadSpeed } from "@justus/core";
import type { FileBytes } from "../ports/drive-store";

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
 * The longest wait between two blocks that counts as transfer. A longer one is mostly the other side
 * having nothing to send yet, and would make a fast connection look slow. With blocks of 64 KiB this is
 * exact from about 0.3 MB/s up; the web shows no speed below 0.4 MB/s.
 */
const MAX_GAP_MS = 200;
/** No speed divides by less than this, so a short burst cannot report a huge rate. */
const MIN_TRANSFER_MS = 250;

export type DownloadSpeedDeps = {
  /** The album a drive's file belongs to; undefined: not an album's file, not counted. */
  albumOf(driveKey: string): string | undefined;
  onSpeed(speed: DownloadSpeed): void;
  now(): number;
  /** Runs `task` once after `delayMs`; returns the cancel. */
  schedule(task: () => void, delayMs: number): () => void;
};
export type DownloadSpeedMeter = { add(arrival: FileBytes): void; stop(): void };

type Bucket = {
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
  /** By the time each bucket starts. */
  buckets: Map<number, Bucket>;
  cancel: () => void;
};
interface StartRunOptions {
  now: number;
}

/** Measures download speed per album from arriving bytes and reports live and done speeds. */
export function createDownloadSpeed(deps: DownloadSpeedDeps): DownloadSpeedMeter {
  const runs = new Map<string, Run>();
  /**
   * Cleared on every tick: a drive's album is looked up once per tick, not once per chunk.
   * A drive with no album is asked again: just after joining, its album may not be set up yet.
   */
  const albumCache = new Map<string, string>();
  let stopped = false;

  function albumFor(driveKey: string): string | undefined {
    const known = albumCache.get(driveKey);
    if (known !== undefined) return known;
    const folderId = deps.albumOf(driveKey);
    if (folderId !== undefined) albumCache.set(driveKey, folderId);
    return folderId;
  }

  function startRun(folderId: string, options: StartRunOptions): Run {
    const run: Run = {
      transferMs: 0,
      lastAt: options.now,
      totalBytes: 0,
      sentUpTo: undefined,
      buckets: new Map(),
      cancel: () => {},
    };
    run.cancel = deps.schedule(() => tick(folderId), TICK_MS);
    runs.set(folderId, run);
    return run;
  }

  function add(arrival: FileBytes): void {
    if (stopped) return;
    const folderId = albumFor(arrival.driveKey);
    if (folderId === undefined) return;
    const now = deps.now();
    const run = runs.get(folderId) ?? startRun(folderId, { now });
    // The phone's clock was set back: what the window holds is now in the future.
    if (now < run.lastAt) run.buckets.clear();
    const transferMs = Math.min(MAX_GAP_MS, Math.max(0, now - run.lastAt));
    run.transferMs += transferMs;
    run.lastAt = now;
    run.totalBytes += arrival.bytes;
    const bucketAt = Math.floor(now / BUCKET_MS) * BUCKET_MS;
    const bucket = run.buckets.get(bucketAt);
    if (bucket) {
      bucket.bytes += arrival.bytes;
      bucket.transferMs += transferMs;
    } else {
      run.buckets.set(bucketAt, { bytes: arrival.bytes, transferMs });
    }
  }

  function tick(folderId: string): void {
    const run = runs.get(folderId);
    if (!run || stopped) return;
    albumCache.clear();
    const now = deps.now();
    for (const bucketAt of run.buckets.keys()) {
      if (bucketAt < run.lastAt - WINDOW_MS) run.buckets.delete(bucketAt);
    }
    if (now - run.lastAt >= IDLE_END_MS) {
      runs.delete(folderId);
      if (run.sentUpTo !== undefined) {
        deps.onSpeed({
          folderId,
          bytesPerSecond: speedOf({ bytes: run.totalBytes, transferMs: run.transferMs }),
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
    let windowBytes = 0;
    let windowMs = 0;
    for (const bucket of run.buckets.values()) {
      windowBytes += bucket.bytes;
      windowMs += bucket.transferMs;
    }
    run.sentUpTo = run.lastAt;
    deps.onSpeed({
      folderId,
      bytesPerSecond: speedOf({ bytes: windowBytes, transferMs: windowMs }),
      isDone: false,
    });
  }

  return {
    add,
    stop() {
      stopped = true;
      for (const run of runs.values()) run.cancel();
      runs.clear();
      albumCache.clear();
    },
  };
}

function speedOf(part: { bytes: number; transferMs: number }): number {
  return Math.round((part.bytes * 1000) / Math.max(MIN_TRANSFER_MS, part.transferMs));
}

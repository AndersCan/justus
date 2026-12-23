/** Follow-clear of the old drives a moved album no longer reads. Every effect comes in
 * through {@link ClearUnreadIo}, so the retry rules run under a fake clock and fake drives. */

export type ClearPass = "cleared" | "waiting" | "failed";
export type ClearEnd = "cleared" | "gone" | "gaveUp";

export interface ClearUnreadIo<D> {
  now(): number;
  /** Resolves on the next write of the new album drive, or after a fallback delay. */
  wait(): Promise<void>;
  log(event: string, fields: Record<string, string | number | boolean | undefined>): void;
  /** False once the album has left this phone or the store closed: nothing is cleared after that. */
  listed(): boolean;
  /** Old drive keys still to clear, as saved on the album record. */
  unread(): string[];
  /** Drops the saved keys once every clear succeeded. */
  forget(): void;
  /** Lets the new album drive refresh; resolves after a short wait at most. */
  settle(): Promise<void>;
  /** Keys the new album's `/earlier.json` lists; empty until it has replicated. */
  readKeep(): Promise<string[]>;
  open(key: string): Promise<readonly [Error | undefined, D | undefined]>;
  /** Clears the old drive for this phone's copy. True when it succeeded. */
  clear(drive: D): Promise<boolean>;
  release(drive: D): void;
}

export interface ClearUnreadOptions {
  /** Short id of the album, for log lines. */
  folder: string;
  /** Short form of a drive key, for log lines. */
  short(key: string): string | undefined;
  /** Give up after this long without the new drive settling; a restart retries. */
  maxMs: number;
}

/** Runs passes until every old drive is cleared, the album leaves, or the time is up. */
export async function runClearUnread<D>(
  io: ClearUnreadIo<D>,
  options: ClearUnreadOptions,
): Promise<ClearEnd> {
  const started = io.now();
  const done = new Set<string>();
  for (let attempt = 1; ; attempt++) {
    const pass = await clearPass(io, { ...options, done });
    if (pass === "cleared") {
      if (!io.listed()) {
        io.log("clearUnread.gone", { folder: options.folder, attempt });
        return "gone";
      }
      io.forget();
      return "cleared";
    }
    if (!io.listed()) {
      io.log("clearUnread.gone", { folder: options.folder, attempt });
      return "gone";
    }
    if (io.now() - started > options.maxMs) {
      io.log("clearUnread.gaveUp", {
        folder: options.folder,
        attempt,
        outcome: pass,
        left: io.unread().length - done.size,
      });
      return "gaveUp";
    }
    await io.wait();
  }
}

interface ClearPassOptions extends ClearUnreadOptions {
  /** Keys an earlier pass cleared: not opened again. */
  done: Set<string>;
}

/** One pass over the unread drives. "waiting": the new drive's `/earlier.json` has not
 * replicated yet. "failed": a drive could not be opened or cleared; retried on the next write. */
async function clearPass<D>(io: ClearUnreadIo<D>, options: ClearPassOptions): Promise<ClearPass> {
  const candidates = io.unread();
  if (candidates.length === 0) return "cleared";
  await io.settle();
  // The new drive always writes it, so an empty list means it has not replicated yet.
  const keep = new Set(await io.readKeep());
  if (keep.size === 0) return "waiting";
  const toClear = candidates.filter((key) => !keep.has(key) && !options.done.has(key));
  const results = await Promise.all(toClear.map((key) => clearKey(io, { ...options, key })));
  return results.every(Boolean) ? "cleared" : "failed";
}

interface ClearKeyOptions extends ClearPassOptions {
  key: string;
}

async function clearKey<D>(io: ClearUnreadIo<D>, options: ClearKeyOptions): Promise<boolean> {
  if (!io.listed()) return false;
  const [openErr, drive] = await io.open(options.key);
  if (openErr || drive === undefined) {
    io.log("clearUnread.openFailed", {
      folder: options.folder,
      drive: options.short(options.key),
      err: openErr?.message ?? "no drive",
    });
    return false;
  }
  // The album can leave during the open.
  const ok = io.listed() && (await io.clear(drive));
  io.release(drive);
  if (ok) options.done.add(options.key);
  return ok;
}

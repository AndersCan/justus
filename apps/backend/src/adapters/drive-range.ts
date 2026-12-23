import { BLOCK_BYTES } from "./drive-writer";
import type { ByteRange, DownloadResult, RangeRead } from "../ports/drive-store";
import { isTimeout } from "../ports/drive-timeout";

type Blob = { blockOffset: number; blockLength: number; byteOffset: number; byteLength: number };

type Found =
  | { kind: "found"; metadata: Record<string, unknown>; blob: Blob | null; blobs: any }
  | { kind: "missing" }
  | { kind: "timedOut" };

type Listened = {
  on(event: string, listener: (...args: any[]) => void): unknown;
  removeListener(event: string, listener: (...args: any[]) => void): unknown;
};

const TIMED_OUT = Symbol("timedOut");

/** The longest a lookup that never waits for a peer takes: more means it waits behind one that does. */
export const LOCAL_LOOKUP_MS = 2_000;

interface LimitOptions {
  ms: number;
}

/**
 * How many blocks of a file are asked for at once. A holder answers what it was asked together in one
 * message of up to 8 MB, and nothing of a message can be used before all of it is here. Asking for a
 * whole file made a slow holder look silent while it was sending: this keeps a message at 512 kB, which
 * takes 30 s only below 140 kbit/s.
 */
const BLOCKS_AT_ONCE = 8;

interface BlockRange {
  from: number;
  to: number;
}

interface BlockFetch {
  /** Resolves when every block is here; rejects after `stop`. */
  done: Promise<void>;
  stop(): void;
}

/** Fetches blocks in order, a few at a time. */
function fetchInOrder(core: any, range: BlockRange): BlockFetch {
  const running = new Set<{ done(): Promise<unknown>; destroy(): void }>();
  let next = range.from;
  let isStopped = false;
  async function fetchNext(): Promise<void> {
    while (next < range.to && !isStopped) {
      const index = next++;
      if (await core.has(index)) continue;
      if (isStopped) return;
      const block = core.download({ start: index, end: index + 1 });
      running.add(block);
      await block.done();
      running.delete(block);
    }
  }
  const lanes = Array.from({ length: BLOCKS_AT_ONCE }, fetchNext);
  return {
    done: Promise.all(lanes).then(() => undefined),
    stop() {
      isStopped = true;
      for (const block of running) block.destroy();
    },
  };
}

/** Resolves with the work's value, or TIMED_OUT when `ms` passes first. */
function within<T>(work: Promise<T>, ms: number): Promise<T | typeof TIMED_OUT> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(resolve, ms, TIMED_OUT);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/**
 * The work's value, or an error with the code REQUEST_TIMEOUT once `ms` pass. A block lookup needs this
 * beside its own `timeout`: hyperbee reads each block under a lock, and a lookup without a limit keeps
 * that lock while no phone answers. Waiting for the lock does not count toward `timeout`.
 */
export async function withinOrThrow<T>(work: Promise<T>, options: LimitOptions): Promise<T> {
  const { ms } = options;
  const value = await within(work, ms);
  if (value === TIMED_OUT) {
    throw Object.assign(new Error(`no answer within ${ms} ms`), { code: "REQUEST_TIMEOUT" });
  }
  return value as T;
}

/** The same items, with an error when one takes longer than `ms`. */
export async function* eachWithin<T>(
  items: AsyncIterable<T>,
  options: LimitOptions,
): AsyncGenerator<T> {
  const iterator = items[Symbol.asyncIterator]();
  let isDone = false;
  try {
    while (!isDone) {
      const step = await withinOrThrow(iterator.next(), options);
      isDone = step.done === true;
      if (!step.done) yield step.value;
    }
  } finally {
    // Not awaited: closing waits for a step that may never end.
    if (!isDone) void iterator.return?.().catch(() => {});
  }
}

/**
 * The store of the drive's file bytes, or undefined when it is not known within `ms`. The drive's
 * first block names it, and `getBlobs` waits for a peer that has that block for as long as it takes.
 */
export async function blobsWithin(raw: any, ms: number): Promise<any> {
  const blobs = await within(raw.getBlobs(), ms);
  return blobs === TIMED_OUT ? undefined : blobs;
}

/** Finds the entry and its blobs. Entry and blobs share one time budget. */
async function findBlob(raw: any, path: string, timeoutMs: number): Promise<Found> {
  const started = Date.now();
  let node: any;
  try {
    node = await within(raw.entry(path, { timeout: timeoutMs, wait: true }), timeoutMs);
  } catch (err) {
    if (isTimeout(err)) return { kind: "timedOut" };
    throw err;
  }
  if (node === TIMED_OUT) return { kind: "timedOut" };
  if (!node) return { kind: "missing" };
  const left = Math.max(0, timeoutMs - (Date.now() - started));
  const blobs = await blobsWithin(raw, left);
  if (!blobs) return { kind: "timedOut" };
  return {
    kind: "found",
    metadata: node.value.metadata ?? {},
    blob: node.value.blob ?? null,
    blobs,
  };
}

/**
 * Resolves true once the first bytes can be read, false on a request timeout.
 * Listeners are removed as soon as it settles, so the consumer owns the stream after.
 */
function firstBytes(stream: Listened): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const detach = () => {
      stream.removeListener("readable", finish);
      stream.removeListener("end", finish);
      stream.removeListener("error", onError);
    };
    // Listening for "error" here keeps an early failure from crashing the process.
    function finish() {
      detach();
      resolve(true);
    }
    function onError(err: unknown) {
      detach();
      if (isTimeout(err)) resolve(false);
      else reject(err);
    }
    stream.on("readable", finish);
    stream.on("end", finish);
    stream.on("error", onError);
  });
}

export async function openRange(
  raw: any,
  path: string,
  options: ByteRange & { timeoutMs: number },
): Promise<RangeRead> {
  const found = await findBlob(raw, path, options.timeoutMs);
  if (found.kind !== "found") return found;
  const size = found.blob?.byteLength ?? 0;
  if (options.start >= size) return { kind: "outside", size, metadata: found.metadata };
  const start = options.start;
  const end = Math.min(options.end, size - 1);
  const stream = found.blobs.createReadStream(found.blob, {
    start,
    end,
    timeout: options.timeoutMs,
    prefetch: false,
  });
  // An error between here and the reader's first listener must not end the process.
  stream.on("error", () => {});
  // Not before the stream has found its place: that search, next to a fetch, brings a block nobody asked for.
  stream.on("open", () => {
    const ahead = fetchInOrder(found.blobs.core, blocksOf(found.blob, { start, end }));
    // The stream asks for each block itself and gives the error.
    ahead.done.catch(() => {});
    stream.on("close", ahead.stop);
  });
  let ready: boolean;
  try {
    ready = await firstBytes(stream);
  } catch (err) {
    stream.destroy();
    throw err;
  }
  if (!ready) {
    stream.destroy();
    return { kind: "timedOut" };
  }
  return { kind: "open", size, metadata: found.metadata, stream, start, end };
}

/** The blocks that hold these bytes of a file written in full blocks. */
function blocksOf(blob: Blob | null, bytes: ByteRange): BlockRange {
  const { blockOffset, blockLength } = blob ?? { blockOffset: 0, blockLength: 0 };
  const last = Math.min(blockLength, Math.floor(bytes.end / BLOCK_BYTES) + 1);
  return { from: blockOffset + Math.floor(bytes.start / BLOCK_BYTES), to: blockOffset + last };
}

/** Bytes of the blocks in [from, to) that are on this device. */
export async function localBytes(core: any, range: BlockRange): Promise<number> {
  let blocks = 0;
  for (let index = range.from; index < range.to; index++) if (await core.has(index)) blocks++;
  return blocks * BLOCK_BYTES;
}

/**
 * True when the file's entry and every block are local. Never waits for a peer. Throws when the lookup
 * ran out of time: false would say the file is not here, and callers delete on that.
 */
export async function hasFile(raw: any, path: string): Promise<boolean> {
  try {
    const node: any = await withinOrThrow(raw.entry(path, { wait: false }), {
      ms: LOCAL_LOOKUP_MS,
    });
    if (!node) return false;
    const blob: Blob | null = node.value.blob ?? null;
    if (!blob || blob.blockLength === 0) return true;
    // Block 0 names the blob core; without it `getBlobs` waits for a peer.
    if (!raw.blobs && !(await raw.core.has(0))) return false;
    const blobs = await raw.getBlobs();
    return await blobs.core.has(blob.blockOffset, blob.blockOffset + blob.blockLength);
  } catch (thrown: unknown) {
    if (isTimeout(thrown)) throw thrown;
    return false;
  }
}

export async function fetchFile(
  raw: any,
  path: string,
  options: { timeoutMs: number; entryMs?: number },
): Promise<DownloadResult> {
  const found = await findBlob(raw, path, options.entryMs ?? options.timeoutMs);
  if (found.kind === "missing") return "missing";
  if (found.kind === "timedOut") return "timedOut";
  const blob = found.blob;
  if (!blob || blob.blockLength === 0) return "here";
  const from = blob.blockOffset;
  const to = from + blob.blockLength;
  // Already local: no peer is needed.
  if (await found.blobs.core.has(from, to)) return "here";
  return fetchBlocks(found.blobs.core, from, to, options.timeoutMs);
}

/**
 * Downloads blocks [from, to). The timer restarts on every block of this file,
 * so a slow file that keeps arriving never times out; only a stall does.
 */
function fetchBlocks(
  core: any,
  from: number,
  to: number,
  timeoutMs: number,
): Promise<DownloadResult> {
  return new Promise((resolve, reject) => {
    const fetch = fetchInOrder(core, { from, to });
    let timer: ReturnType<typeof setTimeout> | undefined;
    let settled = false;

    const stop = (): boolean => {
      if (settled) return false;
      settled = true;
      clearTimeout(timer);
      core.removeListener("download", onDownload);
      core.removeListener("close", onClose);
      fetch.stop();
      return true;
    };
    const done = (result: DownloadResult) => {
      if (stop()) resolve(result);
    };
    const fail = (err: unknown) => {
      if (stop()) reject(err);
    };
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(done, timeoutMs, "timedOut");
    };
    const onDownload = (index: number) => {
      if (index >= from && index < to) arm();
    };
    // A closed core will never deliver the rest, so reject instead of hanging.
    const onClose = () => fail(new Error("drive core closed while fetching"));

    core.on("download", onDownload);
    core.on("close", onClose);
    arm();
    fetch.done
      .then(async () => {
        clearTimeout(timer);
        if (await core.has(from, to)) done("here");
        else fail(new Error("range fetched but not local"));
      })
      .catch(fail);
  });
}

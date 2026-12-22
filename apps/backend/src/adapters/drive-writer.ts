import type { DriveWriter } from "../ports/drive-store";

// Hyperdrive cuts a file into blocks of this size; only the last block is shorter.
const BLOCK_BYTES = 65536;
// Local-only marker holding where an open write's blob starts. Empty means no marker.
const MARKER_KEY = "justus/open-write";

type WriteFile = { path: string; metadata?: Record<string, unknown> };
type Listener = (value?: unknown) => void;
type WaitOptions = { stream: BlockStream; event: string };
type Run = { start: number; end: number };

export type BlobId = { blockOffset: number; blockLength: number; byteLength: number };

export type BlobCore = {
  length: number;
  has(index: number): Promise<boolean>;
  clear(start: number, end: number): Promise<unknown>;
  setUserData(key: string, value: Uint8Array): Promise<unknown>;
  getUserData(key: string): Promise<Uint8Array | undefined>;
};

// The parts of a streamx writable this module uses.
export type BlockStream = {
  id: BlobId;
  write(block: Uint8Array): boolean;
  end(): void;
  destroy(): void;
  on(event: string, listener: Listener): unknown;
  removeListener(event: string, listener: Listener): unknown;
};

export type DriveHandle = {
  getBlobs(): Promise<{
    core: BlobCore;
    createWriteStream(options: { autoDestroy: boolean }): BlockStream;
  }>;
  put(
    path: string,
    bytes: Uint8Array,
    options: { metadata?: Record<string, unknown> },
  ): Promise<unknown>;
  putEntry(
    path: string,
    options: { blob: BlobId; metadata?: Record<string, unknown> },
  ): Promise<unknown>;
  list(prefix: string): AsyncIterable<{ value: { blob?: BlobId } }>;
};

type Session = { core: BlobCore; stream: BlockStream };

export function openDriveWriter(raw: DriveHandle, file: WriteFile): DriveWriter {
  // Ops run one after another so a write never overlaps the end or the abort.
  let chain: Promise<unknown> = Promise.resolve();
  let pending = Buffer.alloc(0);
  let session: Session | undefined;
  let start = -1;
  let markerSet = false;
  let released = false;
  let ended = false;
  let failed = false;
  let streamFailed = false;
  let failure: unknown;
  // Set at call time, so writes issued after end or abort are rejected at once.
  let closing = false;

  function run<T>(task: () => Promise<T>): Promise<T> {
    const next = chain.then(task);
    chain = next.catch(() => undefined);
    return next;
  }

  function throwIfFailed(): void {
    if (failed) throw failure;
  }

  async function openSession(): Promise<Session> {
    const blobs = await raw.getBlobs();
    const stream = blobs.createWriteStream({ autoDestroy: false });
    // A listener keeps a stream error from going unhandled; the first one is kept.
    stream.on("error", (error?: unknown) => {
      streamFailed = true;
      if (!failed) {
        failed = true;
        failure = error;
      }
    });
    return { core: blobs.core, stream };
  }

  // The default buffer is smaller than one block, so every write waits for "drain": no append is
  // under way between two calls, and an abort never races one.
  async function sendBlock(block: Uint8Array): Promise<void> {
    throwIfFailed();
    if (session === undefined) {
      const opening = await openSession();
      session = opening;
      // The blob start is known only once "open" fires, and the marker must be saved before the first append.
      const opened = waitFor({ stream: opening.stream, event: "open" });
      if (!opening.stream.write(block)) await waitFor({ stream: opening.stream, event: "drain" });
      await opened;
      start = opening.stream.id.blockOffset;
      // A marker still there is from a write that failed: its blocks are swept at the next open.
      if ((await readMarker(opening.core)) !== undefined) return;
      await setMarker({ core: opening.core, offset: start });
      markerSet = true;
      return;
    }
    if (!session.stream.write(block)) await waitFor({ stream: session.stream, event: "drain" });
  }

  // Drops what this writer wrote if asked, removes the marker, and frees the lock.
  async function release(dropBlocks: boolean): Promise<void> {
    if (session === undefined || released) return;
    released = true;
    // A failed stream has let go of the lock, so blocks past `start` can be another write's.
    // The marker stays: the next open of the drive clears what no entry names.
    if (streamFailed) return;
    const { core, stream } = session;
    // Clear while the stream still holds the blob lock, then destroy it.
    const hasBlocks = start >= 0 && core.length > start;
    if (dropBlocks && hasBlocks) await core.clear(start, core.length);
    if (markerSet) {
      await removeMarker(core);
      markerSet = false;
    }
    stream.destroy();
  }

  async function fail(error: unknown): Promise<never> {
    if (!failed) {
      failed = true;
      failure = error;
    }
    // The first error is the one reported, so a cleanup error is dropped.
    await release(true).catch(() => undefined);
    throw failure;
  }

  async function writeChunk(chunk: Uint8Array): Promise<void> {
    throwIfFailed();
    // Concat copies the caller's bytes, so the caller may reuse its buffer.
    const all = Buffer.concat([pending, chunk]);
    let offset = 0;
    while (all.length - offset >= BLOCK_BYTES) {
      await sendBlock(all.subarray(offset, offset + BLOCK_BYTES));
      offset += BLOCK_BYTES;
    }
    pending = all.subarray(offset);
  }

  async function finish(): Promise<void> {
    throwIfFailed();
    if (pending.length > 0) {
      const last = pending;
      pending = Buffer.alloc(0);
      await sendBlock(last);
    }
    if (session === undefined) {
      // Nothing was written: store an empty file, the same as a plain put.
      await raw.put(file.path, Buffer.alloc(0), { metadata: file.metadata });
      return;
    }
    const { stream } = session;
    const finished = waitFor({ stream, event: "finish" });
    stream.end();
    await finished;
    await raw.putEntry(file.path, { blob: stream.id, metadata: file.metadata });
    await release(false);
  }

  return {
    write(chunk: Uint8Array): Promise<void> {
      if (closing) return Promise.reject(new Error("drive writer is closed"));
      return run(() => writeChunk(chunk).catch(fail));
    },

    end(): Promise<void> {
      if (closing) return Promise.reject(new Error("drive writer is closed"));
      closing = true;
      return run(() =>
        finish()
          .then(() => {
            ended = true;
          })
          .catch(fail),
      );
    },

    abort(): Promise<void> {
      closing = true;
      return run(async () => {
        if (ended) return;
        await release(true);
      });
    },
  };
}

// Clears blocks left behind by a writer that never ended, e.g. after a crash.
export async function sweepOpenWrite(raw: DriveHandle): Promise<number> {
  const { core } = await raw.getBlobs();
  const from = await readMarker(core);
  if (from === undefined) return 0;

  const live = await liveRanges(raw);
  const orphans: number[] = [];
  for (let index = from; index < core.length; index++) {
    if (!isLive(live, { index })) orphans.push(index);
  }
  const present = await Promise.all(orphans.map((index) => core.has(index)));
  const cleared = present.filter(Boolean).length;
  await Promise.all(groupRuns(orphans).map((run) => core.clear(run.start, run.end)));
  await removeMarker(core);
  return cleared;
}

function waitFor(options: WaitOptions): Promise<void> {
  const { stream, event } = options;
  return new Promise((resolve, reject) => {
    const onDone: Listener = () => {
      stream.removeListener(event, onDone);
      stream.removeListener("error", onError);
      resolve();
    };
    const onError: Listener = (error) => {
      stream.removeListener(event, onDone);
      stream.removeListener("error", onError);
      reject(error);
    };
    stream.on(event, onDone);
    stream.on("error", onError);
  });
}

type IsLiveOptions = { index: number };

function isLive(live: Array<[number, number]>, options: IsLiveOptions): boolean {
  return live.some(([first, after]) => options.index >= first && options.index < after);
}

function groupRuns(indexes: number[]): Run[] {
  const runs: Run[] = [];
  for (const index of indexes) {
    const last = runs.at(-1);
    if (last && last.end === index) {
      last.end = index + 1;
    } else {
      runs.push({ start: index, end: index + 1 });
    }
  }
  return runs;
}

async function liveRanges(raw: DriveHandle): Promise<Array<[number, number]>> {
  const ranges: Array<[number, number]> = [];
  for await (const entry of raw.list("/")) {
    const blob = entry.value.blob;
    if (blob) ranges.push([blob.blockOffset, blob.blockOffset + blob.blockLength]);
  }
  return ranges;
}

type SetMarkerOptions = { core: BlobCore; offset: number };

async function setMarker(options: SetMarkerOptions): Promise<void> {
  await options.core.setUserData(MARKER_KEY, Buffer.from(String(options.offset)));
}

async function removeMarker(core: BlobCore): Promise<void> {
  await core.setUserData(MARKER_KEY, Buffer.alloc(0));
}

async function readMarker(core: BlobCore): Promise<number | undefined> {
  const value = await core.getUserData(MARKER_KEY);
  if (!value || value.length === 0) return undefined;
  return Number(Buffer.from(value).toString());
}

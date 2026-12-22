import type { DriveWriter } from "../ports/drive-store";
import {
  claimRun,
  forgetRuns,
  leftRuns,
  type MarkerCore,
  releaseWriter,
  type Run,
} from "./open-writes";

// Hyperdrive cuts a file into blocks of this size; only the last block is shorter.
export const BLOCK_BYTES = 65536;

type WriteFile = {
  path: string;
  metadata?: Record<string, unknown>;
  /** Told how many bytes an abort or a failure deleted. */
  onDropped?: (bytes: number) => void;
};
type Listener = (value?: unknown) => void;
type WaitOptions = { stream: BlockStream; event: string };

export type BlobId = { blockOffset: number; blockLength: number; byteLength: number };

// The parts of a hypercore a blob write stream uses.
type AppendCore = {
  readonly length: number;
  readonly byteLength: number;
  ready(): Promise<unknown>;
  /** Resolves with the core's length right after these blocks. */
  append(blocks: Uint8Array[]): Promise<{ length: number }>;
};

export type BlobCore = MarkerCore &
  AppendCore & {
    has(index: number): Promise<boolean>;
    clear(start: number, end: number): Promise<unknown>;
  };

/**
 * The parts of a streamx writable this module uses. It holds the drive's blob lock from its first
 * write until it is destroyed, and it destroys itself after "finish" and after an error: the lock is
 * already free when the entry is written, so nothing here may count on it after that.
 */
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
    createWriteStream(options: { core: AppendCore }): BlockStream;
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
type ForgetWriterOptions = { core: BlobCore; left?: Run };
type RunsOptions = { runs: Run[] };
type NamedOptions = { named: Run[] };

export function openDriveWriter(raw: DriveHandle, file: WriteFile): DriveWriter {
  // Names this writer among the open writes of its drive.
  const writer = {};
  // Ops run one after another so a write never overlaps the end or the abort.
  let chain: Promise<unknown> = Promise.resolve();
  let pending = Buffer.alloc(0);
  let session: Session | undefined;
  // Exactly the blocks this writer appended.
  let own: Run | undefined;
  let released = false;
  let ended = false;
  let failed = false;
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

  /**
   * The stream appends through this, so `own` comes from the appends themselves and another
   * write's blocks can never be taken for this one's.
   */
  function recordAppends(core: BlobCore): AppendCore {
    return {
      get length() {
        return core.length;
      },
      get byteLength() {
        return core.byteLength;
      },
      ready: () => core.ready(),
      async append(blocks) {
        const from = own?.start ?? core.length;
        await claimRun(core, { writer, run: { start: from, end: core.length + blocks.length } });
        const appended = await core.append(blocks);
        own = { start: own?.start ?? appended.length - blocks.length, end: appended.length };
        return appended;
      },
    };
  }

  async function openSession(): Promise<Session> {
    const blobs = await raw.getBlobs();
    const stream = blobs.createWriteStream({ core: recordAppends(blobs.core) });
    // A listener keeps a stream error from going unhandled; the first one is kept.
    stream.on("error", (error?: unknown) => {
      if (!failed) {
        failed = true;
        failure = error;
      }
    });
    return { core: blobs.core, stream };
  }

  /**
   * The default buffer is smaller than one block, so every full block waits for "drain": no append
   * is under way between two calls.
   */
  async function sendBlock(block: Uint8Array): Promise<void> {
    throwIfFailed();
    session ??= await openSession();
    const { stream } = session;
    if (!stream.write(block)) await waitFor({ stream, event: "drain" });
  }

  // Frees the lock first, whatever happens next, then clears what this writer wrote.
  async function drop(): Promise<void> {
    if (session === undefined || released) return;
    released = true;
    const { core, stream } = session;
    stream.destroy();
    let left = own;
    try {
      const cleared = own ? await clearUnnamed(raw, { runs: [own] }) : 0;
      left = undefined;
      if (cleared > 0) file.onDropped?.(cleared * BLOCK_BYTES);
    } finally {
      await forgetWriter({ core, left });
    }
  }

  /**
   * A marker that cannot be updated does no harm: the next open of the drive clears only blocks no
   * entry names.
   */
  async function forgetWriter(options: ForgetWriterOptions): Promise<void> {
    await releaseWriter(options.core, { writer, left: options.left }).catch(() => undefined);
  }

  async function fail(error: unknown): Promise<never> {
    if (!failed) {
      failed = true;
      failure = error;
    }
    // The first error is the one reported, so a cleanup error is dropped.
    await drop().catch(() => undefined);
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
    const { core, stream } = session;
    const finished = waitFor({ stream, event: "finish" });
    stream.end();
    await finished;
    await raw.putEntry(file.path, { blob: stream.id, metadata: file.metadata });
    released = true;
    await forgetWriter({ core });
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
        await drop();
      });
    },
  };
}

/** Clears blocks left behind by writers that never ended, e.g. after a crash. Resolves with how many. */
export async function sweepOpenWrite(raw: DriveHandle): Promise<number> {
  const { core } = await raw.getBlobs();
  const left = await leftRuns(core);
  if (left.length === 0) return 0;
  const cleared = await clearUnnamed(raw, { runs: left });
  await forgetRuns(core, { runs: left });
  return cleared;
}

// Clears the blocks of `runs` that no entry names. Resolves with how many were here.
async function clearUnnamed(raw: DriveHandle, options: RunsOptions): Promise<number> {
  const { core } = await raw.getBlobs();
  const named = await namedRuns(raw);
  const unnamed = options.runs.flatMap((run) => withoutNamed(run, { named }));
  const cleared = await Promise.all(unnamed.map((run) => clearRun(core, run)));
  return cleared.reduce((sum, blocks) => sum + blocks, 0);
}

async function clearRun(core: BlobCore, run: Run): Promise<number> {
  const indexes = Array.from({ length: run.end - run.start }, (_, at) => run.start + at);
  const here = await Promise.all(indexes.map((index) => core.has(index)));
  await core.clear(run.start, run.end);
  return here.filter(Boolean).length;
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

/** The parts of `run` outside `options.named`, which is sorted by start. */
function withoutNamed(run: Run, options: NamedOptions): Run[] {
  const parts: Run[] = [];
  let at = run.start;
  for (const { start, end } of options.named) {
    if (start >= run.end) break;
    if (start > at) parts.push({ start: at, end: start });
    at = Math.max(at, end);
  }
  if (at < run.end) parts.push({ start: at, end: run.end });
  return parts;
}

async function namedRuns(raw: DriveHandle): Promise<Run[]> {
  const runs: Run[] = [];
  for await (const entry of raw.list("/")) {
    const blob = entry.value.blob;
    if (blob) runs.push({ start: blob.blockOffset, end: blob.blockOffset + blob.blockLength });
  }
  return runs.sort((a, b) => a.start - b.start);
}

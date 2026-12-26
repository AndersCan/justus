import { BLOCK_BYTES } from "./drive-writer";

export type Blob = {
  blockOffset: number;
  blockLength: number;
  byteOffset: number;
  byteLength: number;
  blockMap?: boolean;
};

type CoreSession = {
  get(index: number): Promise<Uint8Array | null>;
  close(): Promise<unknown>;
};

export interface BlobCore {
  /** True when this phone writes the drive. */
  writable: boolean;
  on(
    event: "download",
    listener: (index: number, byteLength: number, from: unknown) => void,
  ): unknown;
  clear(start: number, end: number): Promise<unknown>;
  session(options: object): CoreSession;
}

/**
 * False when an entry gives a file another number of blocks than its size needs. Every writer cuts a
 * file into full blocks, so then the entry is wrong, and its size says nothing about what a fetch
 * would bring. A block map lists blocks of any size from anywhere; no version writes one.
 */
export function hasOurShape(blob: Blob): boolean {
  const { blockOffset, blockLength, byteOffset, byteLength } = blob;
  const numbers = [blockOffset, blockLength, byteOffset, byteLength];
  if (!numbers.every((count) => Number.isSafeInteger(count) && count >= 0)) return false;
  return !blob.blockMap && blockLength === Math.ceil(byteLength / BLOCK_BYTES);
}

/** What a block of a file holds: every block is full, but the last one ends with the file. */
function bytesOfBlock(file: Blob, index: number): number {
  return Math.min(BLOCK_BYTES, file.byteLength - (index - file.blockOffset) * BLOCK_BYTES);
}

/** The sizes of the blocks seen that are not full, by core. A block never changes, so they stay listed. */
const oddBlocks = new WeakMap<BlobCore, Map<number, number>>();

function oddBlocksOf(core: BlobCore): Map<number, number> {
  const known = oddBlocks.get(core);
  if (known) return known;
  const odd = new Map<number, number>();
  oddBlocks.set(core, odd);
  return odd;
}

interface WatchBlocksOptions {
  onBlock?: (bytes: number) => void;
}

/**
 * From now on the size of each block that arrives is checked; one above BLOCK_BYTES is deleted at once.
 * Not on a drive this phone writes: its blocks can be the only copy.
 */
export function watchBlocks(core: BlobCore, options: WatchBlocksOptions): void {
  if (core.writable || oddBlocks.has(core)) return;
  const odd = oddBlocksOf(core);
  core.on("download", (index, byteLength) => {
    if (options.onBlock && reportsBlocks(core)) options.onBlock(byteLength);
    if (byteLength === BLOCK_BYTES) return;
    odd.set(index, byteLength);
    if (byteLength > BLOCK_BYTES) core.clear(index, index + 1).catch(() => {});
  });
}

/**
 * Hypercore emits "download" on every session of a core, and the sessions of one core share the inner
 * `core.core`. The first session that is open reports; the others report only once it is closed.
 */
const reporterOf = new WeakMap<object, BlobCore & { closed?: boolean }>();

function reportsBlocks(core: BlobCore): boolean {
  const session = core as BlobCore & { core?: object; closed?: boolean };
  const inner = session.core;
  if (!inner) return true;
  const reporter = reporterOf.get(inner);
  if (reporter === core) return true;
  if (reporter && !reporter.closed) return false;
  reporterOf.set(inner, session);
  return true;
}

/** True when a block of this file was seen that no writer makes at its place. */
export function hasWrongBlock(core: BlobCore, file: Blob): boolean {
  const end = file.blockOffset + file.blockLength;
  for (const [index, byteLength] of oddBlocks.get(core) ?? []) {
    const isOfFile = index >= file.blockOffset && index < end;
    if (isOfFile && byteLength !== bytesOfBlock(file, index)) return true;
  }
  return false;
}

/** Ends a read of a file with a block that no writer makes at its place. */
export class WrongBlockError extends Error {
  constructor() {
    super("a block of this file has another size than its place needs");
    this.name = "WrongBlockError";
  }
}

/** Deletes the blocks of a file with a wrong block from this device, and ends what reads it. */
export async function refuseFile(core: BlobCore, file: Blob): Promise<never> {
  if (!core.writable) await core.clear(file.blockOffset, file.blockOffset + file.blockLength);
  throw new WrongBlockError();
}

/**
 * The core as a read stream of one file needs it. The library goes by bytes: it searches the block a
 * byte is in and reads on until it has enough of them, so wrong blocks take it past the file's end.
 * Here the place follows from the size of a full block, and the first wrong block ends the read. A
 * drive this phone writes is read as the library does it.
 */
export function coreOfFile(core: BlobCore, file: Blob) {
  if (core.writable) return core;
  return {
    session(options: object) {
      const session = core.session(options);
      return {
        seek(byte: number): Promise<[index: number, offset: number]> {
          const at = byte - file.byteOffset;
          const index = file.blockOffset + Math.floor(at / BLOCK_BYTES);
          return Promise.resolve([index, at % BLOCK_BYTES]);
        },
        async get(index: number): Promise<Uint8Array | null> {
          const block = await session.get(index);
          if (!block || block.byteLength === bytesOfBlock(file, index)) return block;
          // It can have been here already, and then it did not arrive under the watch.
          oddBlocksOf(core).set(index, block.byteLength);
          return refuseFile(core, file);
        },
        close: () => session.close(),
      };
    },
  };
}

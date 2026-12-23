import { BLOCK_BYTES } from "./drive-writer";

export type Blob = {
  blockOffset: number;
  blockLength: number;
  byteOffset: number;
  byteLength: number;
  blockMap?: boolean;
};

type FileBlocks = Pick<Blob, "blockOffset" | "blockLength">;

interface BlobCore {
  on(event: "download", listener: (index: number, byteLength: number) => void): unknown;
  clear(start: number, end: number): Promise<unknown>;
}

/**
 * False when an entry gives a file another number of blocks than its size needs. Every writer cuts a
 * file into full blocks, so then the entry is wrong, and its size says nothing about what a fetch
 * would bring. A block map lists blocks of any size from anywhere; no version writes one.
 */
export function hasOurShape(blob: Blob): boolean {
  return !blob.blockMap && blob.blockLength === Math.ceil(blob.byteLength / BLOCK_BYTES);
}

/** The blocks above BLOCK_BYTES that arrived, by core. A block never changes, so they stay listed. */
const largeBlocks = new WeakMap<BlobCore, Set<number>>();

/** From now on a block larger than any writer makes is deleted as soon as it arrives. */
export function refuseLargeBlocks(core: BlobCore): void {
  if (largeBlocks.has(core)) return;
  const large = new Set<number>();
  largeBlocks.set(core, large);
  core.on("download", (index, byteLength) => {
    if (byteLength <= BLOCK_BYTES) return;
    large.add(index);
    core.clear(index, index + 1).catch(() => {});
  });
}

/** True when a block of this file was refused. */
export function hasLargeBlock(core: BlobCore, file: FileBlocks): boolean {
  const end = file.blockOffset + file.blockLength;
  for (const index of largeBlocks.get(core) ?? []) {
    if (index >= file.blockOffset && index < end) return true;
  }
  return false;
}

/** Ends a fetch of a file with a block larger than any writer makes. */
export class LargeBlockError extends Error {
  constructor() {
    super("a block of this file is larger than any writer makes");
    this.name = "LargeBlockError";
  }
}

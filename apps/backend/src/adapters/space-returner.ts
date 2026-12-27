/** What a compaction does with data files that hold deleted bytes, as RocksDB numbers it. */
export interface CompactOptions {
  /** 2: drops only files with nothing left in them. 1: copies what is left in the oldest ones, then drops them. */
  blobGarbageCollectionPolicy: 1 | 2;
  /** The share of the files, oldest first, that policy 1 goes through. */
  blobGarbageCollectionAgeCutoff?: number;
  /** 2: also rewrites the part of the index that a compaction leaves alone otherwise. */
  bottommostLevelCompaction: 2;
}

export interface StoreSizes {
  /** What the store takes on the disk. */
  heldBytes: number;
  /** What of that is not deleted. Right only after a compaction. */
  keptBytes: number;
}

export interface SpaceReturnerDeps {
  compact(options: CompactOptions): Promise<unknown>;
  sizes(): Promise<StoreSizes>;
  /** Undefined when it cannot be read. */
  freeBytes(): number | undefined;
  /** The store is about to close: no further pass starts. */
  isClosing(): boolean;
}

/** Copies no photo, so it needs no room. */
const CHEAP_PASS: CompactOptions = {
  blobGarbageCollectionPolicy: 2,
  bottommostLevelCompaction: 2,
};

/** Oldest files first: each pass needs less room than one that copies everything at once. */
const COPYING_CUTOFFS = [0.25, 0.25, 0.5, 1];

/** Stays free while a pass copies. */
const SPARE_BYTES = 64_000_000;

function isTidy({ heldBytes, keptBytes }: StoreSizes): boolean {
  return heldBytes * 10 <= keptBytes * 11;
}

/** See `DriveStore.giveSpaceBack`. Rejects when a pass fails. */
export async function returnSpace(deps: SpaceReturnerDeps): Promise<"given" | "owed"> {
  await deps.compact(CHEAP_PASS);
  for (const cutoff of COPYING_CUTOFFS) {
    const sizes = await deps.sizes();
    if (isTidy(sizes)) return "given";
    const hasRoom = (deps.freeBytes() ?? 0) > sizes.keptBytes + SPARE_BYTES;
    if (!hasRoom || deps.isClosing()) return "owed";
    await deps.compact({
      blobGarbageCollectionPolicy: 1,
      blobGarbageCollectionAgeCutoff: cutoff,
      bottommostLevelCompaction: 2,
    });
  }
  return isTidy(await deps.sizes()) ? "given" : "owed";
}

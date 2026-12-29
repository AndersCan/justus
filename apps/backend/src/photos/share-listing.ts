/** Who shares looks again for what was deleted or blocked meanwhile. This bounds how old all else can be. */
const KEPT_MS = 10 * 60_000;

export interface ShareListingDeps<T> {
  /** What the album lists now. It takes long in a big album. */
  list(folderId: string): Promise<T>;
  now(): number;
}

export interface ListingOptions {
  folderId: string;
}

export interface ShareListing<T> {
  /** What the album listed when the first photo of this share was asked for. */
  of(batch: string, options: ListingOptions): Promise<T>;
  /** The share is over. */
  drop(batch: string): void;
}

/** Keeps what an album lists while one share of it is written. The next share takes its place. */
export function createShareListing<T>(deps: ShareListingDeps<T>): ShareListing<T> {
  let kept: { batch: string; folderId: string; until: number; listing: Promise<T> } | undefined;
  return {
    of(batch, options) {
      const { folderId } = options;
      const isSame = kept?.batch === batch && kept.folderId === folderId;
      if (kept && isSame && deps.now() < kept.until) return kept.listing;
      const listing = deps.list(folderId);
      const mine = { batch, folderId, until: deps.now() + KEPT_MS, listing };
      kept = mine;
      // The next photo tries again.
      listing.catch(() => {
        if (kept === mine) kept = undefined;
      });
      return listing;
    },
    drop(batch) {
      if (kept?.batch === batch) kept = undefined;
    },
  };
}

/**
 * After an album moves, its photos are read from new drives whose bytes this phone may not have.
 * This keeps the phone's own "I hold this photo" marks true: each marked photo is looked at once
 * per drive it is read from, and again later when that failed. Marks of the album before the move
 * wait in `earlier` until then.
 */
export interface CheckedPhoto {
  id: string;
  ext: string;
  driveKey: string;
}

export interface HeldCheckIo {
  /** True when this phone has every byte of the photo on the drive it is read from now. */
  isHere(photo: CheckedPhoto): Promise<boolean>;
  mark(id: string): Promise<void>;
  /** False when the mark could not be deleted. */
  unmark(id: string): Promise<boolean>;
  /** A look that threw; the photo is owed another one. */
  failed(thrown: unknown): void;
}

export interface HeldCheck {
  /** Marks from the album's drive before the move, not yet proven on the new one. */
  addEarlier(ids: Iterable<string>): void;
  run(options: {
    photos: readonly CheckedPhoto[];
    marked: ReadonlySet<string>;
    io: HeldCheckIo;
  }): Promise<void>;
  /** True while a failed check waits for `retryOwed`. */
  owes(): boolean;
  /** Lets the next `run` look again at the photos whose check failed. */
  retryOwed(): void;
}

const FIRST_RETRY_MS = 2_000;
const MAX_RETRY_MS = 5 * 60_000;

/** How long to wait before retry number `attempt` (from 0): 2 seconds, doubling up to 5 minutes. */
export function heldRetryDelay(attempt: number): number {
  return Math.min(FIRST_RETRY_MS * 2 ** attempt, MAX_RETRY_MS);
}

export function createHeldCheck(): HeldCheck {
  const earlier = new Set<string>();
  const seen = new Set<string>();
  const owed = new Set<string>();
  return {
    addEarlier(ids) {
      for (const id of ids) earlier.add(id);
    },
    async run({ photos, marked, io }) {
      const due = photos.filter((photo) => {
        const slot = slotOf(photo);
        if (seen.has(slot) || !(marked.has(photo.id) || earlier.has(photo.id))) return false;
        seen.add(slot);
        return true;
      });
      for (const photo of due) {
        const isSettled = await settle(photo, { isMarked: marked.has(photo.id), io });
        if (!isSettled) owed.add(slotOf(photo));
      }
    },
    owes: () => owed.size > 0,
    retryOwed() {
      for (const slot of owed) seen.delete(slot);
      owed.clear();
    },
  };
}

function slotOf(photo: CheckedPhoto): string {
  return `${photo.driveKey}:${photo.id}`;
}

interface SettleOptions {
  isMarked: boolean;
  io: HeldCheckIo;
}

/** Makes one photo's mark true. False when that failed, so one bad photo never stops the others. */
async function settle(photo: CheckedPhoto, options: SettleOptions): Promise<boolean> {
  const { isMarked, io } = options;
  try {
    const isHere = await io.isHere(photo);
    if (isHere && !isMarked) await io.mark(photo.id);
    if (!isHere && isMarked) return await io.unmark(photo.id);
    return true;
  } catch (thrown: unknown) {
    io.failed(thrown);
    return false;
  }
}

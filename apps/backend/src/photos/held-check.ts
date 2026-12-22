/**
 * After an album moves, its photos are read from new drives whose bytes this phone may not have.
 * This keeps the phone's own "I hold this photo" marks true: each marked photo is looked at once
 * per drive it is read from. Marks of the album before the move wait in `earlier` until then.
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
  unmark(id: string): Promise<void>;
}

export interface HeldCheck {
  /** Marks from the album's drive before the move, not yet proven on the new one. */
  addEarlier(ids: Iterable<string>): void;
  run(options: {
    photos: readonly CheckedPhoto[];
    marked: ReadonlySet<string>;
    io: HeldCheckIo;
  }): Promise<void>;
}

export function createHeldCheck(): HeldCheck {
  const earlier = new Set<string>();
  const seen = new Set<string>();
  return {
    addEarlier(ids) {
      for (const id of ids) earlier.add(id);
    },
    async run({ photos, marked, io }) {
      const due = photos.filter((photo) => {
        const slot = `${photo.driveKey}:${photo.id}`;
        if (seen.has(slot) || !(marked.has(photo.id) || earlier.has(photo.id))) return false;
        seen.add(slot);
        return true;
      });
      for (const photo of due) {
        const isHere = await io.isHere(photo);
        const isMarked = marked.has(photo.id);
        if (isHere && !isMarked) await io.mark(photo.id);
        if (!isHere && isMarked) await io.unmark(photo.id);
      }
    },
  };
}

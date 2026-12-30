import type { Photo } from "@justus/core";

/** Of how many photos the drive is asked for the small picture, each time an album is listed. */
export const MOST_PICTURES_ASKED = 20;

/** How long all the asking for one album may take, in ms: the page waits for every album together. */
export const MOST_ASKING_MS = 2_000;

interface PickOptions {
  /** The Cover photo as `readCoverKey` gives it: `<member.key>:<id>`, compared exactly. */
  marked: string | undefined;
  /** Whether the bytes of the photo's small picture are on this phone. */
  isPictureHere(photo: Photo): Promise<boolean>;
}

/**
 * Picks the photo an album card shows on this phone: the first in look order whose small picture is here, or
 * undefined. Ask `isPictureHere` at most `MOST_PICTURES_ASKED` times, one at a time; a rejection counts as no.
 * `MOST_ASKING_MS` after the first ask, the photo asked for then, and every photo that would need one, count as no.
 * The result is the same object as in `photos`, and `photos` is not changed.
 */
export async function pickCardPhoto(
  photos: readonly Photo[],
  options: PickOptions,
): Promise<Photo | undefined> {
  let isTimeUp = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeUp = new Promise<false>((resolve) => {
    timer = setTimeout(() => {
      isTimeUp = true;
      resolve(false);
    }, MOST_ASKING_MS);
  });
  try {
    let asked = 0;
    for (const photo of inLookOrder(photos, options)) {
      if (photo.mine) {
        if (hasOwnCopyHere(photo)) return photo;
        continue;
      }
      const canAsk = !isTimeUp && asked < MOST_PICTURES_ASKED;
      if (photo.thumbUrl === undefined || !canAsk) continue;
      asked += 1;
      if (await Promise.race([isPictureHereSafely(options, photo), timeUp])) return photo;
    }
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

function inLookOrder(photos: readonly Photo[], options: PickOptions): Photo[] {
  const marked = photos.find((photo) => `${photo.member.key}:${photo.id}` === options.marked);
  if (marked === undefined) return [...photos];
  return [marked, ...photos.filter((photo) => photo !== marked)];
}

function hasOwnCopyHere(photo: Photo): boolean {
  if (photo.thumbUrl !== undefined) return true;
  return photo.video === undefined && photo.original === undefined;
}

function isPictureHereSafely(options: PickOptions, photo: Photo): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    resolve(options.isPictureHere(photo));
  }).catch(() => false);
}

import type { ComputerProgress, ComputerSaving, OwnComputer, Photo } from "@justus/core";
import { countedUntilOf, savesNow } from "../own-computer/album-on-computer";

/** How much of everything a computer has. */
export interface SavedCount {
  /** From 0 to `total`. */
  saved: number;
  /** More than 0. */
  total: number;
}

type CountedPhoto = Pick<Photo, "folderId" | "addedAt">;

export interface SavedThereOptions {
  /** The photos of every album, as this phone lists them. */
  photos: readonly CountedPhoto[];
  /** What is left to save there, as the row says it; undefined while that is not known. */
  saves: ComputerProgress | undefined;
}

/**
 * On the phone: how much one of the person's computers has, for its bar. Undefined when nothing is left or known. An album
 * the computer said nothing of yet counts as not saved. Photos added since it counted can be in the count or not, so the
 * larger of the two numbers is what is left: the bar never says more than is there.
 */
export function savedThere(
  computer: Pick<OwnComputer, "albums">,
  options: SavedThereOptions,
): SavedCount | undefined {
  const { saves, photos } = options;
  const { albums } = computer;
  if (saves === undefined || albums === undefined) return undefined;
  if (saves.photosLeft === 0 && saves.albumsLeft === 0) return undefined;
  const byAlbum = new Map(albums.map((album) => [album.id, { album, listed: 0, added: 0 }]));
  for (const { folderId, addedAt } of photos) {
    const counted = byAlbum.get(folderId ?? "");
    if (counted === undefined) continue;
    counted.listed += 1;
    if (addedAt > countedUntilOf(counted.album)) counted.added += 1;
  }
  let total = -(saves.notKept ?? 0);
  let left = 0;
  for (const { album, listed, added } of byAlbum.values()) {
    total += listed;
    left += album.photosLeft === undefined ? listed : Math.max(album.photosLeft, added);
  }
  if (total <= 0) return undefined;
  return { saved: Math.max(0, total - left), total };
}

/** "getting": the computer does not know the photos yet. "done": it lacks nothing it knows of. */
export type SavingStage = "getting" | "saving" | "done";

/** On the computer: how far it is with its person's albums. */
export function savingStage(saving: ComputerSaving | undefined): SavingStage {
  if (saving === undefined) return "getting";
  if (saving.albumsLeft > 0 && saving.photos === 0) return "getting";
  if (saving.photosLeft > 0 || saving.albumsLeft > 0) return "saving";
  return "done";
}

/** On the computer: how much of the photos it knows is here; undefined while it knows none. */
export function savedHere(saving: ComputerSaving): SavedCount | undefined {
  const { photos, photosLeft } = saving;
  if (photos === 0) return undefined;
  return { saved: Math.max(0, photos - photosLeft), total: photos };
}

export interface PhotosOptions {
  /** The photos of every album: a computer that is off knows nothing of new ones. Undefined until they are listed. */
  photos: readonly Photo[] | undefined;
}

/** What is left to save there. Undefined while "everything" could be said too soon. */
export function savesOf(
  computer: OwnComputer,
  options: PhotosOptions,
): ComputerProgress | undefined {
  const { photos } = options;
  if (photos !== undefined) return savesNow(computer, { photos });
  const { saves } = computer;
  return saves && saves.photosLeft + saves.albumsLeft > 0 ? saves : undefined;
}

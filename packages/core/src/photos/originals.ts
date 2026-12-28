import type { OriginalFacts } from "./original-facts";
import type { Photo } from "./types";

/**
 * What an album holds, as its `/folder.json` says. `copies`: a smaller copy of every photo.
 * `originals`: every photo as it was picked, and videos as in `copies`. `newer`: a kind this version does not know.
 * `unread`: the file has not arrived. For the last two nothing is added, copied or fetched ahead.
 */
export type AlbumKind = "copies" | "originals" | "newer" | "unread";

/** A format the page can draw, which it finds out with a tiny sample of each. */
export type ShownFormat = Exclude<OriginalFacts["format"], "other">;

/** Who else has an original that is on this phone. `elsewhere`: a phone connected now or in the last 30 days. */
export type HolderMark = "elsewhere" | "notSeenLately" | "onlyHere";

/**
 * Why an original is not on screen yet. A photo without one can be loaded.
 * - `fetching`: it is on its way from another phone.
 * - `waitingForFormat`: this phone cannot show it, and a phone was asked for a JPEG.
 * - `nobodyCanOpen`: every phone asked said no; asked again when another one connects.
 * - `cleared`: its space was cleared here; opening it fetches it again.
 * - `nobodyHasIt`: no phone connected now has it.
 * - `cannotOpen`: the file is damaged, refused, or of a kind Justus never opens.
 */
export type OriginalState =
  | "fetching"
  | "waitingForFormat"
  | "nobodyCanOpen"
  | "cleared"
  | "nobodyHasIt"
  | "cannotOpen";

/** For cause "original": where one original stands now. Without `state` it can be loaded: load its `url` again. */
export type OriginalChange = { id: string; state?: OriginalState };

/** A picked file to add as it is. The album is always named, never "the active one". */
export type AddOriginalArgs = {
  path: string;
  folderId: string;
  name?: string;
  /** The grid picture; left out when the phone could not open the photo. */
  thumb?: string;
  takenAt?: string;
};

/** `wasHere`: somebody in the album had added the same file, so nothing was stored and `photo` is theirs. */
export type AddedOriginal = { photo: Photo; wasHere?: true };

/** What the person was told before they confirmed leaving. */
export type LastCopiesShown = {
  /** How many photos of others nobody else may have. */
  lastCopies?: number | undefined;
  /** That this could not be checked. */
  isUnchecked?: boolean | undefined;
};

/**
 * `ok` is false when there are more last copies than was shown, or when that could not be checked and the person was
 * not told so. Nothing changed then: show what is in here and ask again.
 */
export type LeaveResult = { ok: boolean } & LastCopiesShown;

/** Originals to take off this phone. Without `ids`: every one of the album that another phone may have. */
export type ClearRequest = { folderId: string; ids?: string[] };

/** `nobodyConfirmed`: no phone in the album answered that it has the photo. `inUse`: it was being sent or read. */
export type KeptWhy = "nobodyConfirmed" | "inUse";

export type ClearResult = {
  cleared: number;
  /** What the phone has back now: 0 while the space is still to come back (`StorageReport.isSpaceOwed`). */
  freedBytes: number;
  /** What stayed on this phone, counted by reason. Empty when all went. */
  kept: { why: KeptWhy; count: number }[];
};

/** Backend → web push payload for the `photos.clearing` dispatch. `done` counts photos cleared or kept. */
export type ClearProgress = { folderId: string; done: number; total: number };

export type EmptyResult = {
  /** What the phone has back now: 0 while the space is still to come back. */
  freedBytes: number;
  /** As in `StorageReport`. */
  isSpaceOwed?: true;
};

export type MarkTotal = { count: number; bytes: number };

export type AlbumStorage = {
  folderId: string;
  name: string;
  kind: AlbumKind;
  isArchived: boolean;
  /** Bytes of the album on this phone, everybody's photos and videos together. */
  bytes: number;
  /** Only for an Originals album: its originals on this phone, by who else has them. */
  marks?: Record<HolderMark, MarkTotal>;
};

/** What Justus keeps on this phone. */
export type StorageReport = {
  totalBytes: number;
  /** Free on the whole phone. */
  freeBytes: number;
  /** What "Empty" frees. A converted photo it leaves, as Download all is on, counts under its album. */
  cacheBytes: number;
  albums: AlbumStorage[];
  /** Set while photos are being cleared. */
  clearing?: ClearProgress;
  /** Set when space was cleared that the phone does not have back yet; tried again at the next start. */
  isSpaceOwed?: true;
  /** The store takes no photos and clears none until Justus starts again: giving space back failed. */
  needsRestart?: true;
};

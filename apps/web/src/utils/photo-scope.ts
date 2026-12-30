import type { FolderSummary, Photo } from "@justus/core";
import { formatMonthGroup, sameMonth } from "./time";

import { copy } from "../copy/copy";
import { type AlbumCover, albumCover } from "../cover-photo/cover-photo";
import { type ItemCount, countItems } from "./items-text";
/** Which slice of the cross-album photo list the Photos page is showing. */
export type PhotoScope = { kind: "all" } | { kind: "mine" } | { kind: "album"; id: string };

/** Photos added within this window lead the timeline as "Recently added". */
export const RECENT_MS = 7 * 24 * 60 * 60 * 1000;

export function photosInScope(photos: Photo[], scope: PhotoScope): Photo[] {
  if (scope.kind === "mine") return photos.filter((p) => p.mine);
  if (scope.kind === "album") return photos.filter((p) => p.folderId === scope.id);
  return photos;
}

/** Of an album this phone was removed from, its own photos and those it has in full. A list from before the Remove holds more. */
export function photosStillHere(photos: Photo[], folders: readonly FolderSummary[]): Photo[] {
  const outOf = new Set(folders.filter((f) => f.notice?.kind === "removed").map((f) => f.id));
  if (outOf.size === 0) return photos;
  return photos.filter((p) => !outOf.has(p.folderId ?? "") || p.mine || p.holders?.here);
}

export type PhotoGroup = { label: string; photos: Photo[] };

/** The two timelines: when photos were taken (the real one, from EXIF) or
 * when they were added to Justus. */
export type PhotoSort = "taken" | "added";

/** When the photo was taken (ms epoch), else when it was added. A zone-less
 * `takenAt` parses as local time, so camera wall-clock time is kept. */
export function takenTime(photo: Photo): number {
  const t = photo.takenAt ? Date.parse(photo.takenAt) : NaN;
  return Number.isNaN(t) ? photo.addedAt : t;
}

const timeFor = (sort: PhotoSort) => (sort === "taken" ? takenTime : (p: Photo) => p.addedAt);

/** Newest first on the chosen timeline. Stable, so ties keep list order. */
export function sortPhotos(photos: Photo[], sort: PhotoSort): Photo[] {
  const time = timeFor(sort);
  return [...photos].sort((a, b) => time(b) - time(a));
}

/** Newest-first photos as timeline groups, one per calendar month. By date
 * added, the last week leads as "Recently added". */
export function groupPhotos(photos: Photo[], sort: PhotoSort, now = Date.now()): PhotoGroup[] {
  const time = timeFor(sort);
  const groups: PhotoGroup[] = [];
  for (const photo of sortPhotos(photos, sort)) {
    const at = time(photo);
    const label =
      sort === "added" && now - at < RECENT_MS
        ? copy("photo_scope.recently_added")
        : formatMonthGroup(at);
    const last = groups[groups.length - 1];
    const lastAt = last && time(last.photos[last.photos.length - 1]);
    if (last && last.label === label && (label === "Recently added" || sameMonth(at, lastAt))) {
      last.photos.push(photo);
    } else {
      groups.push({ label, photos: [photo] });
    }
  }
  return groups;
}

/** The month most of a group's photos were taken in, when that is not the month they were added. */
export type TakenMonth = { month: string; count: number };

/** Counts photos whose `takenAt` parses and falls in a different month than `addedAt`;
 * the month with most photos wins. */
export function takenMonthOf(photos: Photo[]): TakenMonth | undefined {
  const counts = new Map<string, number>();
  for (const photo of photos) {
    const at = photo.takenAt ? Date.parse(photo.takenAt) : NaN;
    if (Number.isNaN(at) || sameMonth(at, photo.addedAt)) continue;
    const month = formatMonthGroup(at);
    counts.set(month, (counts.get(month) ?? 0) + 1);
  }
  let best: TakenMonth | undefined;
  for (const [month, count] of counts) {
    if (!best || count > best.count) best = { month, count };
  }
  return best;
}

export type AlbumCard = {
  folder: FolderSummary;
  cover: AlbumCover | undefined;
  count: ItemCount;
};

/** One card per album: the photo it shows, and how many photos and videos the album has. */
export function albumCards(folders: FolderSummary[], photos: Photo[]): AlbumCard[] {
  return folders.map((folder) => {
    const own = photos.filter((p) => p.folderId === folder.id);
    return { folder, cover: albumCover(own), count: countItems(own) };
  });
}

/** Albums this device can add photos to (Viewers and pending joins cannot). */
export function addTargets(folders: FolderSummary[]): FolderSummary[] {
  return folders.filter((f) => f.role !== "reader" && !f.pending);
}

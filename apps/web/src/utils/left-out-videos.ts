import type { DownloadProgress, KeepAll, Photo } from "@justus/core";
import { lackingPhotos } from "./lacking-photos";

/** The videos of an album that Download all leaves out because they are big. */
export interface LeftOutVideos {
  count: number;
  /** Of all of them together. */
  bytes: number;
}

interface LeftOutOptions {
  keepAll: KeepAll | undefined;
  /** What comes now. */
  progress?: DownloadProgress | undefined;
}

/**
 * What `keepAll.skipsBigVideos` leaves out of an album's `photos` and this phone still lacks, without one that was put
 * first and comes now. Undefined when there is none, or while it is not known what is here.
 */
export function leftOutVideos(
  photos: readonly Photo[],
  options: LeftOutOptions,
): LeftOutVideos | undefined {
  const { keepAll, progress } = options;
  if (keepAll?.skipsBigVideos !== true) return undefined;
  const kept = new Set(lackingPhotos(photos, keepAll));
  const leftOut = lackingPhotos(photos).filter(
    (photo) =>
      !kept.has(photo) && photo.holders?.kind === "inAlbum" && photo.id !== progress?.photoId,
  );
  if (leftOut.length === 0) return undefined;
  return {
    count: leftOut.length,
    bytes: leftOut.reduce((sum, { size }) => sum + size, 0),
  };
}

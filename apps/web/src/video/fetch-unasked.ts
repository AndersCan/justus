import { BIG_VIDEO_BYTES, type FolderSummary, type Photo } from "@justus/core";

export interface FetchUnaskedOptions {
  isOnMobileData: boolean;
  albums: readonly Pick<FolderSummary, "id" | "keepAll">[];
}

/** Whether opening this video may fetch it without a press: always off mobile data, and on it only where its album may be kept on this phone over mobile data, big videos included when this one is big. */
export function mayFetchUnasked(
  photo: Pick<Photo, "size" | "folderId">,
  options: FetchUnaskedOptions,
): boolean {
  const { isOnMobileData, albums } = options;
  if (!isOnMobileData) {
    return true;
  }
  const keepAll = albums.find(({ id }) => id === photo.folderId)?.keepAll;
  if (keepAll?.mobileData !== true) {
    return false;
  }
  return keepAll.skipsBigVideos !== true || photo.size <= BIG_VIDEO_BYTES;
}

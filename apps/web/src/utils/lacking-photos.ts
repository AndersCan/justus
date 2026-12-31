import { BIG_VIDEO_BYTES, type KeepAll, type Photo } from "@justus/core";
import { isHeldHere } from "./video-words";

type KeptPhoto = Pick<Photo, "mine" | "holders"> &
  Partial<Pick<Photo, "video" | "size" | "original" | "originalState">>;

/** Fetched only when it is opened. One that is not here cannot be shown only when it was cleared too. */
function isCleared({ originalState }: Pick<KeptPhoto, "originalState">): boolean {
  return originalState === "cleared" || originalState === "cannotShow";
}

/** What this phone still has to get of an album; without what it cleared, and the big videos it leaves out. */
export function lackingPhotos<P extends KeptPhoto>(photos: readonly P[], keepAll?: KeepAll): P[] {
  const skipsBigVideos = keepAll?.skipsBigVideos === true;
  return photos.filter((photo) => {
    const isBigVideo = photo.video !== undefined && (photo.size ?? 0) > BIG_VIDEO_BYTES;
    const isLeftOut = (skipsBigVideos && isBigVideo) || isCleared(photo);
    return !isHeldHere(photo) && !isLeftOut;
  });
}

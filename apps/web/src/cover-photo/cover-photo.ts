import { FOR_GRID } from "@justus/core";
import type { Photo } from "@justus/core";

/**
 * What a grid or a card loads. An original can be huge, on another phone, or of a kind the page cannot draw, and a
 * video's own address is the whole video, so only their grid picture is asked for. The whole file of somebody else is
 * sent only while it is small enough.
 */
export function smallPictureUrl(photo: Photo): string | undefined {
  const { thumbUrl, original, video, mine, url } = photo;
  const isOnlyThumb = original !== undefined || video !== undefined;
  if (thumbUrl !== undefined || isOnlyThumb) return thumbUrl;
  return mine ? url : `${url}${FOR_GRID}`;
}

/** The photo on an album's card, and the address of its small picture. */
export interface AlbumCover {
  photo: Photo;
  pictureUrl: string;
}

/** The key an album's file stores a Cover photo under: `<member.key>:<id>`, as they are on the photo. */
export function coverKeyOf(photo: Pick<Photo, "id" | "member">): string {
  return `${photo.member.key}:${photo.id}`;
}

/**
 * The photo an album's card shows, from `photos` in newest-added order: the first with `isOnCard` that has a
 * small picture, else the first with a small picture. undefined when none has one. Does not change `photos`.
 */
export function albumCover(photos: readonly Photo[]): AlbumCover | undefined {
  let firstWithPicture: AlbumCover | undefined;
  for (const photo of photos) {
    const pictureUrl = smallPictureUrl(photo);
    if (pictureUrl === undefined) continue;
    if (photo.isOnCard) return { photo, pictureUrl };
    firstWithPicture ??= { photo, pictureUrl };
  }
  return firstWithPicture;
}

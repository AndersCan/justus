import type { Photo } from "@justus/core";
import { copy } from "../copy/copy";

/** How many of some album items are photos and how many are videos. */
export interface ItemCount {
  photos: number;
  videos: number;
}

type Item = Pick<Photo, "video"> | { video?: boolean };

/** An item with `video` set is a video; every other one is a photo. */
export function countItems(items: readonly Item[]): ItemCount {
  const videos = items.filter((item) => Boolean(item.video)).length;
  return { photos: items.length - videos, videos };
}

/** "3 photos and 2 videos". A kind with none is left out; nothing at all is "0 photos". */
export function itemsText(count: ItemCount): string {
  const { photos, videos } = count;
  if (videos === 0) {
    return copy("count.photos", { photos });
  }
  if (photos === 0) {
    return copy("count.videos", { videos });
  }
  return copy("count.photos_and_videos", { photos, videos });
}

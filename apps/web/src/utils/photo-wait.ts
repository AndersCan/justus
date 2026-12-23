import type { Photo, PhotoMember, SyncMember } from "@justus/core";
import { type ItemCount, countItems } from "./items-text";

/** What the album page says about photos on their way. Videos are left out: a video comes only when a person plays it, so it is on its way to nobody by itself. A part is unset when it would say nothing. */
export type PhotoWait = {
  /** Photos whose preview this phone lacks while a phone that has them is connected. */
  coming?: ItemCount;
  /** Photos this phone has that at least one member's phone said it lacks, and how many phones lack some. */
  waitsFor?: { count: ItemCount; phones: PhotoMember[] };
};

/** `photos` are one album's; `members` its status members. */
export function photoWait(
  photos: readonly Photo[],
  members: readonly Pick<SyncMember, "key" | "connected">[],
): PhotoWait {
  const connected = new Set(members.filter((m) => m.connected).map((m) => m.key));
  const coming: Photo[] = [];
  const waiting: Photo[] = [];
  const phones = new Map<string, PhotoMember>();
  for (const photo of photos) {
    if (photo.video !== undefined) continue;
    const holders = photo.holders;
    if (photo.thumbUrl === undefined || holders === undefined || holders.kind !== "inAlbum")
      continue;
    if (!holders.here && !holders.previewHere) {
      const sources = [...holders.others, ...holders.previews];
      if (sources.some((s) => connected.has(s.key))) coming.push(photo);
    } else if (holders.waiting.length > 0) {
      waiting.push(photo);
      for (const m of holders.waiting) phones.set(m.key, m);
    }
  }
  return {
    ...(coming.length > 0 ? { coming: countItems(coming) } : {}),
    ...(waiting.length > 0
      ? {
          waitsFor: {
            count: countItems(waiting),
            phones: [...phones.values()],
          },
        }
      : {}),
  };
}

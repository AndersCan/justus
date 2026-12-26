import type { PickedMediaItem, PickedVideoItem } from "@justus/core";
import type { AddSource } from "../machines/photo-add-machine";

/** One pick by kind, each in picked order. */
export interface SplitPick {
  photos: AddSource[];
  videos: PickedVideoItem[];
}

export function splitPick(items: readonly PickedMediaItem[]): SplitPick {
  return {
    photos: items
      .filter((item) => item.kind === "photo")
      .map((photo) => ({ ...photo, kind: "path" })),
    videos: items.filter((item) => item.kind === "video").map(({ kind: _, ...video }) => video),
  };
}

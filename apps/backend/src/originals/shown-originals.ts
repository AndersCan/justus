import type { AlbumKind } from "@justus/core";
import type { DerivedPhoto } from "../gallery-order.ts";
import { FILE_KINDS } from "./add-original.ts";

export interface ShownOptions {
  kind: AlbumKind;
}

/**
 * The entries an album shows. In an Originals album a photo without a valid `original` record is left out, and the
 * record says of what type the file is, not the name another member gave it. An album of smaller copies has no originals.
 */
export function showPhotos(photos: readonly DerivedPhoto[], options: ShownOptions): DerivedPhoto[] {
  const { kind } = options;
  return photos.flatMap((photo) => {
    const { original, ...entry } = photo;
    if (photo.video !== undefined) return [entry];
    if (kind === "copies") return [entry];
    if (original === undefined) return kind === "originals" ? [] : [entry];
    return [{ ...entry, original, mime: FILE_KINDS[original.format].mime }];
  });
}

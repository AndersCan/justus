/** Photos for the tests of Originals albums. No `node:*` imports, so the Bare runner can use it. */
import {
  GPS_EXIF,
  jpeg,
  segment,
} from "../../../packages/core/src/photos/inspect/testing-photo.ts";

/** A photo of about `kilobytes` that names the place it was taken; `seed` makes its bytes its own. */
export function photoOf(kilobytes: number, seed: number): Buffer {
  const filler = Array.from({ length: Math.ceil(kilobytes / 60) }, () =>
    segment(0xef, new Uint8Array(60 * 1024).fill(seed)),
  );
  return Buffer.from(jpeg({ width: 400, height: 300, extra: [GPS_EXIF, ...filler] }));
}

/** The small picture of a photo that the album's grid shows. */
export function gridPicture(): Buffer {
  return Buffer.from(jpeg({ width: 100, height: 75 }));
}

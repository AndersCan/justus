/** An HDR photo as an iPhone writes it, and the JPEG a phone should make of it. Also bundled for Bare. */
import {
  auxC,
  heic,
  hvcC,
  ispe,
  photoItem,
} from "../../../packages/core/src/photos/inspect/testing-heic.ts";
import {
  GOOGLE_XMP,
  ISO_NUMBERS,
  ISO_VERSION,
  jpeg,
  jpegWithInner,
  png,
} from "../../../packages/core/src/photos/inspect/testing-photo.ts";

const SIZE = { width: 64, height: 48 };
const LAYER_SIZE = { width: 32, height: 24 };
const APPLE_LAYER = "urn:com:apple:photo:2020:aux:hdrgainmap";

export const HEIC_PHOTO = heic({
  items: [
    photoItem(1, SIZE),
    { id: 2, type: "hvc1", properties: [ispe(LAYER_SIZE), hvcC(LAYER_SIZE), auxC(APPLE_LAYER)] },
  ],
  references: [{ type: "auxl", from: 2, to: [1] }],
});

/** As an older iPhone writes it, or any with HDR turned off: no layer and no brightness curve. */
export const PLAIN_HEIC = heic({ items: [photoItem(1, SIZE)] });
export const PLAIN_PNG = png(SIZE);

export const HEIC_AS_JPEG = jpegWithInner({
  ...SIZE,
  extra: [GOOGLE_XMP, ISO_VERSION],
  inner: [jpeg({ ...LAYER_SIZE, extra: [GOOGLE_XMP, ISO_NUMBERS] })],
});

/** A photo of the same size without HDR: wrong for the HDR photo, right for the plain ones. */
export const DULL_JPEG = jpeg(SIZE);

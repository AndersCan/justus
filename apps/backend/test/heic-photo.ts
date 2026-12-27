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

export const HEIC_AS_JPEG = jpegWithInner({
  ...SIZE,
  extra: [GOOGLE_XMP, ISO_VERSION],
  inner: [jpeg({ ...LAYER_SIZE, extra: [GOOGLE_XMP, ISO_NUMBERS] })],
});

/** The photo in the right size but without its HDR layer. */
export const DULL_JPEG = jpeg(SIZE);

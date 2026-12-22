/** Exif tags that only say how to draw the picture. Apple's JPEG writer adds some to every file. */
const DRAWING_TAGS = new Set([
  0x0112, // Orientation
  0x011a, // XResolution
  0x011b, // YResolution
  0x0128, // ResolutionUnit
  0x0213, // YCbCrPositioning
  0x8769, // Where the Exif tags are
  0x9000, // ExifVersion
  0x9101, // ComponentsConfiguration
  0xa000, // FlashpixVersion
  0xa001, // ColorSpace
  0xa002, // PixelXDimension
  0xa003, // PixelYDimension
  0xa406, // SceneCaptureType
]);
const EXIF_POINTER = 0x8769;
const EXIF_START = "Exif\0\0";
const APP1 = 0xe1;
const START_OF_SCAN = 0xda;
const FILL = 0xff;
const TAG_BYTES = 12;

/**
 * Whether a JPEG says more than how to draw it: a place, a time, a camera. Everyone in the album
 * gets the poster as it is, so such a poster is refused. What cannot be read counts as yes.
 */
export function hasPrivateMetadata(jpeg: Uint8Array): boolean {
  const view = new DataView(jpeg.buffer, jpeg.byteOffset, jpeg.byteLength);
  let at = 2;
  while (at + 4 <= jpeg.byteLength && jpeg[at] === FILL) {
    const marker = jpeg[at + 1];
    if (marker === START_OF_SCAN) {
      return false;
    }
    if (marker === FILL) {
      at += 1;
      continue;
    }
    const end = at + 2 + view.getUint16(at + 2);
    if (marker === APP1 && !isDrawingExif(jpeg.subarray(at + 4, end))) {
      return true;
    }
    at = end;
  }
  return false;
}

/** The other kind of APP1 is XMP, which can hold all that Exif can. */
function isDrawingExif(segment: Uint8Array): boolean {
  const start = String.fromCharCode(...segment.subarray(0, EXIF_START.length));
  if (start !== EXIF_START) {
    return false;
  }
  try {
    return hasOnlyDrawingTags(segment.subarray(EXIF_START.length));
  } catch {
    // A tag list that runs past the end.
    return false;
  }
}

function hasOnlyDrawingTags(tiff: Uint8Array): boolean {
  const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
  const isLittle = view.getUint16(0) === 0x4949;
  const lists = [view.getUint32(4, isLittle)];
  // The main list, and at most the one Exif list it points to.
  for (const list of lists) {
    const count = view.getUint16(list, isLittle);
    for (let index = 0; index < count; index += 1) {
      const entry = list + 2 + index * TAG_BYTES;
      const tag = view.getUint16(entry, isLittle);
      if (!DRAWING_TAGS.has(tag)) {
        return false;
      }
      if (tag === EXIF_POINTER && lists.length === 1) {
        lists.push(view.getUint32(entry + 8, isLittle));
      }
    }
  }
  return true;
}

import { readU8 } from "../../video/mp4/byte-fields";
import type { HeaderReader } from "./header-reader";
import { ISO_HDR_START, MPF_START, XMP_START } from "./jpeg-picture";
import { type JpegSegment, MARKER } from "./jpeg-segments";
import { latinText } from "./latin-text";
import { readTiffList, readTiffU32, type TiffEntry } from "./tiff-entries";
import { readXmpTags } from "./xmp-tags";

/** Tables, frames of the common codings and scans. */
const DRAWING_MARKERS = new Set([0xdb, 0xc4, 0xc0, 0xc1, 0xc2, MARKER.startOfScan, 0xdd]);
const JFIF_BYTES = 14;
const EXIF_START = "Exif\0\0";
const EXIF_LIST_TAG = 0x8769;
const TIFF_HEAD_BYTES = 8;
const TIFF_ENTRY_BYTES = 12;
const FRACTION_BYTES = 8;
const FRACTION_TYPE = 5;
/** Types whose one value fits in the entry itself: bytes, 16 and 32 bits. */
const TYPE_BYTES = new Map([
  [1, 1],
  [3, 2],
  [4, 4],
  [7, 1],
]);

/** Exif tags that only say how to draw the picture. */
const DRAWING_TAGS = new Set([
  0x0112, // Orientation
  0x011a, // XResolution
  0x011b, // YResolution
  0x0128, // ResolutionUnit
  0x0213, // YCbCrPositioning
  EXIF_LIST_TAG,
  0x9000, // ExifVersion
  0x9101, // ComponentsConfiguration
  0xa000, // FlashpixVersion
  0xa001, // ColorSpace
  0xa002, // PixelXDimension
  0xa003, // PixelYDimension
  0xa406, // SceneCaptureType
]);

/** XMP vocabularies a file with a gain map needs. Any other one may name a place or a camera. */
const HDR_VOCABULARIES = new Set([
  "adobe:ns:meta/",
  "http://www.w3.org/1999/02/22-rdf-syntax-ns#",
  "http://ns.adobe.com/hdr-gain-map/1.0/",
  "http://ns.google.com/photos/1.0/container/",
  "http://ns.google.com/photos/1.0/container/item/",
  "http://ns.apple.com/HDRGainMap/1.0/",
  "http://ns.apple.com/pixeldatainfo/1.0/",
]);

/** Whether a segment holds only what is needed to draw the picture. What is not known does not. */
export async function isCleanSegment(reader: HeaderReader, segment: JpegSegment): Promise<boolean> {
  const { marker } = segment;
  if (DRAWING_MARKERS.has(marker)) return true;
  if (![MARKER.app0, MARKER.app1, MARKER.app2, MARKER.app14].some((known) => known === marker)) {
    return false;
  }
  const bytes = await reader.read(segment.start, segment.end - segment.start);
  const text = latinText(bytes);
  switch (marker) {
    case MARKER.app0: {
      // Bytes 12 and 13 are the size of a small picture inside.
      const hasPicture = readU8(bytes, 12) * readU8(bytes, 13) !== 0;
      return text.startsWith("JFIF\0") && bytes.length === JFIF_BYTES && !hasPicture;
    }
    case MARKER.app1: {
      if (text.startsWith(XMP_START)) return isHdrXmp(text.slice(XMP_START.length));
      return text.startsWith(EXIF_START) && isDrawingExif(bytes.subarray(EXIF_START.length));
    }
    case MARKER.app2:
      return ["ICC_PROFILE\0", MPF_START, ISO_HDR_START].some((start) => text.startsWith(start));
    default:
      return text.startsWith("Adobe");
  }
}

/** Only drawing tags, and no bytes that no tag accounts for. */
function isDrawingExif(tiff: Uint8Array): boolean {
  const first = readTiffList(tiff, { offset: readTiffU32(tiff, 4) });
  // The next list describes a small picture of its own.
  if (first === undefined || first.next !== 0) return false;
  const lists = [first];
  const pointers = first.entries.filter(({ tag }) => tag === EXIF_LIST_TAG);
  // Thousands could point at one long list, which would be read again for each.
  if (pointers.length > 1) return false;
  for (const { value } of pointers) {
    const list = readTiffList(tiff, { offset: value });
    const isNested = list?.entries.some((entry) => entry.tag === EXIF_LIST_TAG) ?? true;
    if (list === undefined || isNested) return false;
    lists.push(list);
  }
  let neededBytes = TIFF_HEAD_BYTES;
  for (const { entries } of lists) {
    neededBytes += 2 + entries.length * TIFF_ENTRY_BYTES + 4;
    for (const entry of entries) {
      if (!DRAWING_TAGS.has(entry.tag) || !isSmallNumber(entry)) return false;
      if (entry.type === FRACTION_TYPE) neededBytes += FRACTION_BYTES;
    }
  }
  return tiff.length <= neededBytes;
}

/** A number in the entry itself, or one fraction: no room for words. */
function isSmallNumber(entry: TiffEntry): boolean {
  const { type, count } = entry;
  if (type === FRACTION_TYPE) return count === 1;
  return count * (TYPE_BYTES.get(type) ?? Infinity) <= 4;
}

/** Only tags and attributes from the HDR vocabularies. */
function isHdrXmp(xmp: string): boolean {
  const { tags, isPlain } = readXmpTags(xmp);
  if (!isPlain || tags.length === 0) return false;
  const names = tags.flatMap(({ name, attributes }) => [name, ...attributes.keys()]);
  const declared = new Set(["xmlns", "xml"]);
  for (const { attributes } of tags) {
    for (const [name, value] of attributes) {
      if (!name.startsWith("xmlns")) continue;
      if (!HDR_VOCABULARIES.has(value)) return false;
      declared.add(name.slice("xmlns:".length));
    }
  }
  return names.every((name) => name === "xmlns" || declared.has(prefixOf(name)));
}

function prefixOf(name: string): string {
  const colon = name.indexOf(":");
  return colon === -1 ? "" : name.slice(0, colon);
}

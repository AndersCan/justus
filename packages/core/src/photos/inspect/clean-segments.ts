import { readU8 } from "../../video/mp4/byte-fields";
import type { HeaderReader } from "./header-reader";
import { ISO_HDR_START, MPF_START, XMP_START } from "./jpeg-picture";
import { type JpegSegment, MARKER } from "./jpeg-segments";
import { latinText } from "./latin-text";
import { readTiffList, readTiffU32 } from "./tiff-entries";

const EXIF_START = "Exif\0\0";
const EXIF_LIST_TAG = 0x8769;
const ASCII_TYPE = 2;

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
  if (marker < MARKER.app0) return true;
  if (![MARKER.app0, MARKER.app1, MARKER.app2, MARKER.app14].some((known) => known === marker)) {
    return false;
  }
  const bytes = await reader.read(segment.start, segment.end - segment.start);
  const text = latinText(bytes);
  switch (marker) {
    case MARKER.app0:
      // Bytes 12 and 13 are the size of a small picture inside.
      return text.startsWith("JFIF\0") && readU8(bytes, 12) * readU8(bytes, 13) === 0;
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

function isDrawingExif(tiff: Uint8Array): boolean {
  const first = readTiffList(tiff, { offset: readTiffU32(tiff, 4) });
  // The next list describes a small picture of its own.
  if (first === undefined || first.next !== 0) return false;
  const pending = [...first.entries];
  for (const { tag, type, value } of first.entries) {
    if (tag !== EXIF_LIST_TAG) continue;
    const list = readTiffList(tiff, { offset: value });
    const isNested = list?.entries.some((entry) => entry.tag === EXIF_LIST_TAG) ?? true;
    if (isNested || type === ASCII_TYPE) return false;
    pending.push(...(list?.entries ?? []));
  }
  return pending.every((entry) => DRAWING_TAGS.has(entry.tag) && entry.type !== ASCII_TYPE);
}

function isHdrXmp(xmp: string): boolean {
  // Comments and entities can hide text; a zero byte means a wider encoding this cannot read.
  if (xmp.includes("<!") || xmp.includes("\0")) return false;
  const names = [...xmp.matchAll(/xmlns(?::[\w.-]+)?\s*=\s*(?:"([^"]*)"|'([^']*)')/g)];
  const declared = xmp.match(/xmlns/g) ?? [];
  if (names.length === 0 || names.length !== declared.length) return false;
  return names.every(([, double, single]) => HDR_VOCABULARIES.has(double ?? single ?? ""));
}

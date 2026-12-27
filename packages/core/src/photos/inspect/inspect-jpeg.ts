import type { HdrLayer } from "../original-facts";
import { readU16, readU32 } from "../../video/mp4/byte-fields";
import type { HeaderReader, OffsetOptions } from "./header-reader";
import { type JpegPicture, readJpegPicture } from "./jpeg-picture";
import { readExtendedXmp } from "./extended-xmp";
import { findGainMaps, type GainMapPlace } from "./gain-map-list";
import { findPictureEnd, hasPictureAt } from "./jpeg-segments";
import { latinText } from "./latin-text";
import type { PhotoHeader } from "./photo-header";
import { readTiffList, readTiffU32 } from "./tiff-entries";

export interface JpegFile {
  main: JpegPicture;
  /** The other pictures the main one lists: gain maps, previews. */
  inner: JpegPicture[];
  /** A film the main picture lists or that follows its pictures. */
  hasFilm: boolean;
}

const MAX_INNER_PICTURES = 16;
const PICTURE_LIST_TAG = 0xb002;
const PICTURE_ENTRY_BYTES = 16;
const GOOGLE_HDR = "http://ns.adobe.com/hdr-gain-map/1.0/";
const APPLE_HDR =
  /http:\/\/ns\.apple\.com\/HDRGainMap\/1\.0\/|urn:com:apple:photo:2020:aux:hdrgainmap/;
const FILM_IN_XMP = /[:"']MotionPhoto["'=>]|:MicroVideo["'=>]/;

export async function inspectJpeg(reader: HeaderReader): Promise<PhotoHeader | undefined> {
  const file = await readJpegFile(reader);
  if (file === undefined) return undefined;
  const { main, inner } = file;
  const pixels = main.width * main.height;
  const hdrLayers = layersOf(inner);
  let innerPixels = 0;
  let progressivePixels = main.isProgressive ? pixels : 0;
  for (const picture of inner) {
    const area = picture.width * picture.height;
    innerPixels = Math.max(innerPixels, area);
    if (picture.isProgressive) progressivePixels = Math.max(progressivePixels, area);
  }
  return {
    format: "jpeg",
    width: main.width,
    height: main.height,
    hdr: hdrLayers.length > 0 ? "yes" : "no",
    hdrLayers,
    maybeMotion: file.hasFilm,
    codedPixels: pixels,
    innerPixels,
    progressivePixels,
  };
}

/** The main picture and those it lists, from their markers. undefined once the reader failed. */
export async function readJpegFile(reader: HeaderReader): Promise<JpegFile | undefined> {
  const main = await readJpegPicture(reader, { offset: 0 });
  if (main === undefined) return undefined;
  const places = await readGainMapPlaces(reader, main);
  if (places === undefined) return reader.fail("broken");
  const listed = await readPictureLists(reader, main);
  const inXmp = await gainMapOffsets(reader, { main, places });
  const offsets = new Set([...listed.offsets, ...inXmp]);
  if (offsets.size > MAX_INNER_PICTURES) return reader.fail("header-too-large");
  const inner: JpegPicture[] = [];
  for (const offset of offsets) {
    // An editor that drops the other pictures often leaves the list behind.
    if (!(await hasPictureAt(reader, { offset }))) continue;
    const picture = await readJpegPicture(reader, { offset });
    if (picture === undefined) return undefined;
    inner.push(picture);
  }
  const hasFilm =
    FILM_IN_XMP.test(main.xmp) ||
    (await hasFilmAt(reader, { offset: listed.end })) ||
    (await hasSamsungFilm(reader));
  return reader.failure() === undefined ? { main, inner, hasFilm } : undefined;
}

function layersOf(pictures: JpegPicture[]): HdrLayer[] {
  const layers: HdrLayer[] = [];
  if (pictures.some((picture) => picture.hasIsoNumbers)) layers.push("iso");
  if (pictures.some((picture) => picture.xmp.includes(GOOGLE_HDR))) layers.push("google");
  if (pictures.some((picture) => APPLE_HDR.test(picture.xmp))) layers.push("apple");
  return layers;
}

interface PictureList {
  offsets: number[];
  /** Where the last listed picture ends, 0 without a list. */
  end: number;
}

/** The Multi-Picture Format lists: offsets count from the start of their TIFF block. */
async function readPictureLists(reader: HeaderReader, main: JpegPicture): Promise<PictureList> {
  const list: PictureList = { offsets: [], end: 0 };
  for (const span of main.pictureLists) {
    const tiff = await reader.read(span.start, span.end - span.start);
    const tags = readTiffList(tiff, { offset: readTiffU32(tiff, 4) });
    const table = tags?.entries.find((entry) => entry.tag === PICTURE_LIST_TAG);
    if (table === undefined) continue;
    const tableEnd = Math.min(table.value + table.count, tiff.length);
    for (let at = table.value; at + PICTURE_ENTRY_BYTES <= tableEnd; at += PICTURE_ENTRY_BYTES) {
      const bytes = readTiffU32(tiff, at + 4);
      const offset = readTiffU32(tiff, at + 8);
      const start = offset === 0 ? 0 : span.start + offset;
      if (start > 0) list.offsets.push(start);
      list.end = Math.max(list.end, start + bytes);
    }
  }
  return list;
}

/** Of every list in XMP. undefined when a block is not one that a camera or editor writes. */
async function readGainMapPlaces(
  reader: HeaderReader,
  main: JpegPicture,
): Promise<GainMapPlace[] | undefined> {
  const all: GainMapPlace[] = [];
  for (const block of [main.xmp, ...(await readExtendedXmp(reader, main))]) {
    // It could give every tag a value that is not in the text.
    if (block.replaceAll("\0", "").includes("<!DOCTYPE")) return undefined;
    const places = findGainMaps(block);
    if (places === undefined) return undefined;
    for (const place of places) all.push(place);
  }
  return all;
}

interface GainMapOffsetsOptions {
  main: JpegPicture;
  places: GainMapPlace[];
}

/** Only for a photo with a list in XMP, the main picture is read through to where it ends. */
async function gainMapOffsets(
  reader: HeaderReader,
  options: GainMapOffsetsOptions,
): Promise<number[]> {
  const { main, places } = options;
  if (places.length === 0) return [];
  const mainEnd = await findPictureEnd(reader, { offset: main.scanData });
  if (mainEnd === undefined) return [];
  return places.flatMap(({ afterMain, beforeEnd }) =>
    [mainEnd + afterMain, reader.size - beforeEnd].filter((offset) => offset > 0),
  );
}

async function hasFilmAt(reader: HeaderReader, options: OffsetOptions): Promise<boolean> {
  const { offset } = options;
  if (offset === 0 || offset + 8 > reader.size) return false;
  const bytes = await reader.read(offset, 8);
  return latinText(bytes.subarray(4)) === "ftyp";
}

const SAMSUNG_FILM = 0x0a30;
const MAX_SAMSUNG_LIST_BYTES = 4096;

/** Samsung ends a file with a list of the extra parts it holds: "SEFH", entries, length, "SEFT". */
async function hasSamsungFilm(reader: HeaderReader): Promise<boolean> {
  if (reader.size < 8) return false;
  const tail = await reader.read(reader.size - 8, 8);
  if (latinText(tail.subarray(4)) !== "SEFT") return false;
  const [first = 0, second = 0] = tail;
  const length = first + second * 256;
  const start = reader.size - 8 - length;
  if (length > MAX_SAMSUNG_LIST_BYTES || start < 0) return false;
  const list = await reader.read(start, length);
  if (readU32(list, 0) !== 0x53454648) return false;
  for (let at = 12; at + 12 <= list.length; at += 12) {
    // Little-endian, so the two bytes are swapped.
    const swapped = readU16(list, at + 2);
    if ((swapped >> 8) + (swapped & 255) * 256 === SAMSUNG_FILM) return true;
  }
  return false;
}

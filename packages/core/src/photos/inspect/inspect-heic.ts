import type { HdrLayer } from "../original-facts";
import { readFourcc, readU16, readU32, readU64, readU8 } from "../../video/mp4/byte-fields";
import type { BoxBudget } from "../../video/mp4/child-boxes";
import type { HeaderReader } from "./header-reader";
import { type HeicItem, type HeicItems, readHeicItems } from "./heic-items";
import type { CodedSize } from "./hevc-size";
import { isHdrTransfer } from "./inspect-png";
import type { PhotoHeader } from "./photo-header";

const APPLE_GAIN_MAP = "urn:com:apple:photo:2020:aux:hdrgainmap";
/** Coded pictures are rounded up to whole blocks, 64 pixels at most. */
const MAX_BLOCK = 64;
const MAX_META_BOXES = 2000;
/** Boxes that make the file cut when they run past its end. Anything else there is a tail some app added. */
const PHOTO_BOXES = new Set(["mdat", "moov", "mpvd", "meta"]);

/** "other" when the main picture is not HEVC, so the file is not a HEIC photo. */
export async function inspectHeic(
  reader: HeaderReader,
): Promise<PhotoHeader | "other" | undefined> {
  const file = await readTopLevel(reader);
  if (file === undefined) return undefined;
  const budget: BoxBudget = { remaining: MAX_META_BOXES };
  const heic = readHeicItems(file.meta, budget);
  if (heic === undefined) return reader.fail(budget.remaining < 1 ? "header-too-large" : "broken");
  const main = heic.items.get(heic.primary);
  if (main === undefined) return reader.fail("broken");
  if (!isHevcPicture(heic, { id: heic.primary })) return "other";
  const codedPixels = await measureItems(reader, heic);
  if (codedPixels === undefined || main.stated === undefined) return reader.fail("size-mismatch");
  const hdrLayers = layersOf(heic);
  const { width, height } = shownSize(main.stated, main);
  return {
    format: "heic",
    width,
    height,
    hdr: hdrLayers.length > 0 ? "yes" : hdrWithoutLayer(main),
    hdrLayers,
    maybeMotion: file.hasFilm,
    codedPixels,
    uncroppedPixels: pixelsOf(main.stated),
    innerPixels: innerPixelsOf(heic),
    progressivePixels: 0,
  };
}

/** Decoders pass over a crop that does not fit the picture. */
function shownSize(stated: CodedSize, options: Pick<HeicItem, "cropped">): CodedSize {
  const { cropped } = options;
  if (cropped === undefined) return stated;
  const isInside = cropped.width <= stated.width && cropped.height <= stated.height;
  return isInside && cropped.width > 0 && cropped.height > 0 ? cropped : stated;
}

function hdrWithoutLayer(main: HeicItem): PhotoHeader["hdr"] {
  return main.transfer !== undefined && isHdrTransfer(main.transfer) ? "unknown" : "no";
}

interface TopLevel {
  /** The content of the meta box, after its version. */
  meta: Uint8Array;
  hasFilm: boolean;
}

async function readTopLevel(reader: HeaderReader): Promise<TopLevel | undefined> {
  let meta: Uint8Array | undefined;
  let hasFilm = false;
  let cursor = 0;
  while (cursor + 8 <= reader.size && reader.takePart()) {
    const head = await reader.read(cursor, 8);
    const type = readFourcc(head, 4);
    const isLarge = readU32(head, 0) === 1;
    const headBytes = isLarge ? 16 : 8;
    const size = isLarge ? readU64(await reader.read(cursor + 8, 8), 0) : readU32(head, 0);
    const length = size === 0 ? reader.size - cursor : (size ?? 0);
    if (length < headBytes) {
      if (meta !== undefined) break;
      return reader.fail("broken");
    }
    if (cursor + length > reader.size) {
      if (meta !== undefined && !PHOTO_BOXES.has(type)) break;
      return reader.fail("broken");
    }
    // A moov box makes the file a sequence of pictures; mpvd is a whole film beside the photo.
    if (type === "moov") return reader.fail("animated");
    if (type === "mpvd") hasFilm = true;
    if (type === "meta") {
      const start = cursor + headBytes + 4;
      const isDamaged = meta !== undefined || cursor + length < start;
      if (isDamaged) return reader.fail("broken");
      meta = await reader.read(start, cursor + length - start);
    }
    cursor += length;
  }
  if (reader.failure() !== undefined) return undefined;
  return meta === undefined ? reader.fail("broken") : { meta, hasFilm };
}

interface ItemOptions {
  id: number;
}

/** An HEVC picture, or a grid of nothing but HEVC pictures. */
function isHevcPicture(heic: HeicItems, options: ItemOptions): boolean {
  const type = heic.items.get(options.id)?.type;
  if (type !== "grid") return type === "hvc1";
  const tiles = tilesOf(heic, options);
  return tiles.length > 0 && tiles.every((tile) => heic.items.get(tile)?.type === "hvc1");
}

function tilesOf(heic: HeicItems, options: ItemOptions): number[] {
  const { id } = options;
  return heic.references.find((entry) => entry.type === "dimg" && entry.from === id)?.to ?? [];
}

/** Pixels of the largest picture a decoder may be asked for. undefined when a size is not true. */
async function measureItems(reader: HeaderReader, heic: HeicItems): Promise<number | undefined> {
  let largest = 0;
  for (const [id, item] of heic.items) {
    if (item.type === "hvc1") {
      if (!isSameSize(item)) return undefined;
      largest = Math.max(largest, pixelsOf(item.coded));
    }
    if (item.type === "grid") {
      const pixels = await measureGrid(reader, { heic, id });
      if (pixels === undefined) return undefined;
      largest = Math.max(largest, pixels);
    }
  }
  return largest;
}

function isSameSize(item: HeicItem): boolean {
  const { stated, coded } = item;
  if (stated === undefined || coded === undefined) return false;
  const isWidthSame = Math.abs(stated.width - coded.width) <= MAX_BLOCK;
  return isWidthSame && Math.abs(stated.height - coded.height) <= MAX_BLOCK;
}

function pixelsOf(size: CodedSize | undefined): number {
  return size === undefined ? 0 : size.width * size.height;
}

interface MeasureGridOptions {
  heic: HeicItems;
  id: number;
}

/** A grid has a size of its own, which decoders use, and may name one tile many times. */
async function measureGrid(
  reader: HeaderReader,
  options: MeasureGridOptions,
): Promise<number | undefined> {
  const { heic, id } = options;
  const stated = heic.items.get(id)?.stated;
  const place = heic.places.get(id);
  if (stated === undefined || place === undefined) return undefined;
  if (place.pieces !== 1 || place.from === "elsewhere") return undefined;
  const grid =
    place.from === "inline"
      ? heic.inlineData.subarray(place.offset, place.offset + 12)
      : await reader.read(place.offset, Math.min(12, Math.max(8, reader.size - place.offset)));
  const isWide = (readU8(grid, 1) & 1) === 1;
  const width = isWide ? readU32(grid, 4) : readU16(grid, 4);
  const height = isWide ? readU32(grid, 8) : readU16(grid, 6);
  const tiles = tilesOf(heic, { id });
  const isCountTrue = tiles.length === (readU8(grid, 2) + 1) * (readU8(grid, 3) + 1);
  const isSizeTrue = width === stated.width && height === stated.height;
  if (!isCountTrue || !isSizeTrue) return undefined;
  let pixels = 0;
  for (const tile of tiles) pixels += pixelsOf(heic.items.get(tile)?.coded);
  return pixels;
}

/** Tiles are left out: the tiles of a small photo may be larger than the photo. */
function innerPixelsOf(heic: HeicItems): number {
  const parts = new Set<number>([heic.primary]);
  for (const [id, item] of heic.items) {
    if (item.type === "grid") for (const tile of tilesOf(heic, { id })) parts.add(tile);
  }
  let largest = 0;
  for (const [id, item] of heic.items) {
    if (!parts.has(id)) largest = Math.max(largest, pixelsOf(item.stated));
  }
  return largest;
}

/** A layer counts when it is a picture of its own that the file ties to the main picture. */
function layersOf(heic: HeicItems): HdrLayer[] {
  let hasIso = false;
  let hasApple = false;
  for (const { type, from, to } of heic.references) {
    const item = heic.items.get(from);
    if (type === "dimg" && item?.type === "tmap") {
      const [base, gainMap] = to;
      const isLayer = gainMap !== undefined && isHevcPicture(heic, { id: gainMap });
      hasIso ||= isLayer && base === heic.primary && gainMap !== base;
    }
    if (type === "auxl" && item?.purpose === APPLE_GAIN_MAP) {
      hasApple ||= to.includes(heic.primary) && isHevcPicture(heic, { id: from });
    }
  }
  const layers: HdrLayer[] = [];
  if (hasIso) layers.push("iso");
  if (hasApple) layers.push("apple");
  return layers;
}

import { readU16, readU8 } from "../../video/mp4/byte-fields";
import type { HeaderReader, OffsetOptions, OnwardOptions } from "./header-reader";

/** One marker of a JPEG and the bytes that belong to it, without its length field. */
export interface JpegSegment {
  marker: number;
  start: number;
  end: number;
}

export const MARKER = {
  prefix: 0xff,
  /** For arithmetic coding, but decoders skip it anywhere, and read on right behind it. */
  temporary: 0x01,
  startOfPicture: 0xd8,
  endOfPicture: 0xd9,
  startOfScan: 0xda,
  app0: 0xe0,
  app1: 0xe1,
  app2: 0xe2,
  app14: 0xee,
} as const;

export async function hasPictureAt(reader: HeaderReader, options: OffsetOptions): Promise<boolean> {
  const { offset } = options;
  if (offset + 3 > reader.size) return false;
  const bytes = await reader.read(offset, 3);
  const isStart = readU16(bytes, 0) === 0xffd8;
  return isStart && readU8(bytes, 2) === MARKER.prefix;
}

/** The marker at this offset. undefined once the reader failed. */
export async function nextSegment(
  reader: HeaderReader,
  options: OffsetOptions,
): Promise<JpegSegment | undefined> {
  let cursor = options.offset;
  while (reader.takePart()) {
    const bytes = await reader.read(cursor, 2);
    const marker = readU8(bytes, 1);
    if (readU8(bytes, 0) !== MARKER.prefix || marker === 0) return reader.fail("broken");
    if (marker === MARKER.prefix) {
      cursor += 1;
      continue;
    }
    const start = cursor + 2;
    if (isBare(marker)) {
      return { marker, start, end: start };
    }
    const length = readU16(await reader.read(start, 2), 0);
    const end = start + length;
    if (length < 2 || end > reader.size) return reader.fail("broken");
    return { marker, start: start + 2, end };
  }
  return undefined;
}

export interface FindScanEndOptions extends OffsetOptions, OnwardOptions {}

/** Where the marker after a scan's picture data is. undefined once the reader failed. */
export async function findScanEnd(
  reader: HeaderReader,
  options: FindScanEndOptions,
): Promise<number | undefined> {
  let cursor = options.offset;
  while (reader.failure() === undefined) {
    const chunk = await reader.readOnward(cursor, { budget: options.budget });
    const found = findMarker(chunk);
    if (found !== undefined) return cursor + found;
    if (cursor + chunk.length >= reader.size) return reader.fail("broken");
    // The last byte may be the first half of a marker.
    cursor += chunk.length - 1;
  }
  return undefined;
}

/** Where a picture ends, from the data of one of its scans on. undefined once the reader failed. */
export async function findPictureEnd(
  reader: HeaderReader,
  options: OffsetOptions,
): Promise<number | undefined> {
  const budget = "scans";
  let cursor = await findScanEnd(reader, { offset: options.offset, budget });
  while (cursor !== undefined) {
    const segment = await nextSegment(reader, { offset: cursor });
    if (segment === undefined || segment.marker === MARKER.endOfPicture) return segment?.end;
    const isScan = segment.marker === MARKER.startOfScan;
    cursor = isScan ? await findScanEnd(reader, { offset: segment.end, budget }) : segment.end;
  }
  return undefined;
}

function findMarker(chunk: Uint8Array): number | undefined {
  let at = chunk.indexOf(MARKER.prefix);
  while (at !== -1 && at + 1 < chunk.length) {
    const next = readU8(chunk, at + 1);
    const isData = next === 0 || next === MARKER.prefix || isRestart(next);
    if (!isData) return at;
    at = chunk.indexOf(MARKER.prefix, at + 1);
  }
  return undefined;
}

/** A marker with nothing after it, not even a length. */
function isBare(marker: number): boolean {
  const isEdge = marker === MARKER.startOfPicture || marker === MARKER.endOfPicture;
  return isEdge || marker === MARKER.temporary || isRestart(marker);
}

function isRestart(marker: number): boolean {
  return marker >= 0xd0 && marker <= 0xd7;
}

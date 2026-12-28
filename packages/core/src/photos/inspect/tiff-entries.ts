import { readU16, readU32, readU8 } from "../../video/mp4/byte-fields";

export interface TiffEntry {
  tag: number;
  type: number;
  count: number;
  /** The value, or where it is when it does not fit in four bytes. */
  value: number;
}

export interface TiffList {
  entries: TiffEntry[];
  /** Offset of the next list, 0 when this is the last. */
  next: number;
}

export interface TiffListOptions {
  offset: number;
}

const ENTRY_BYTES = 12;

export function isLittleEndian(tiff: Uint8Array): boolean {
  return readU16(tiff, 0) === 0x4949;
}

/** A 32-bit number in the byte order the block names. */
export function readTiffU32(tiff: Uint8Array, offset: number): number {
  if (!isLittleEndian(tiff)) return readU32(tiff, offset);
  const low = readU8(tiff, offset) + readU8(tiff, offset + 1) * 256;
  const high = readU8(tiff, offset + 2) + readU8(tiff, offset + 3) * 256;
  return high * 65536 + low;
}

function readTiffU16(tiff: Uint8Array, offset: number): number {
  if (!isLittleEndian(tiff)) return readU16(tiff, offset);
  return readU8(tiff, offset) + readU8(tiff, offset + 1) * 256;
}

/** One tag list of a TIFF block (Exif, MPF). undefined when it runs past the end. */
export function readTiffList(tiff: Uint8Array, options: TiffListOptions): TiffList | undefined {
  const { offset } = options;
  const count = readTiffU16(tiff, offset);
  const end = offset + 2 + count * ENTRY_BYTES;
  if (offset < 8 || end > tiff.length) return undefined;
  const entries: TiffEntry[] = [];
  for (let at = offset + 2; at < end; at += ENTRY_BYTES) {
    entries.push({
      tag: readTiffU16(tiff, at),
      type: readTiffU16(tiff, at + 2),
      count: readTiffU32(tiff, at + 4),
      value: readTiffU32(tiff, at + 8),
    });
  }
  return { entries, next: end + 4 <= tiff.length ? readTiffU32(tiff, end) : 0 };
}

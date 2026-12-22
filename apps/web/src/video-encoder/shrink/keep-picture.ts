import { EncoderError } from "../encoder-error";

/** H.264 unit types that a decoder needs: slices, parameter sets and the start of a picture. */
const PICTURE_UNITS: ReadonlySet<number> = new Set([1, 2, 3, 4, 5, 7, 8, 9]);
/** The last of the H.265 unit types that hold slices and parameter sets. */
const LAST_HEVC_PICTURE_UNIT = 34;
/** Coded pictures never hold more than two zero bytes in a row, but some cameras pad their end. */
const HOLE_BYTES = 512;
const TYPE_BITS = 0x1f;
/** Where the `avcC` or `hvcC` record says how long the length before each unit is. */
const LENGTH_SIZE_AT = { avc: 4, hevc: 21 };

export type UnitCodec = keyof typeof LENGTH_SIZE_AT;

export function nalLengthBytes(
  description: AllowSharedBufferSource | undefined,
  codec: UnitCodec = "avc",
): number {
  if (!description) {
    throw new EncoderError("unsupported-source", "no setup record");
  }
  const record = ArrayBuffer.isView(description)
    ? new Uint8Array(description.buffer, description.byteOffset, description.byteLength)
    : new Uint8Array(description);
  return ((record[LENGTH_SIZE_AT[codec]] ?? 0) & 3) + 1;
}

/**
 * Leaves out units that carry no picture. Cameras put text there, such as the place, the camera
 * and captions, and a copied frame would carry it along.
 */
export function keepPicture(frame: Uint8Array, lengthBytes: number): Uint8Array {
  if (hasHole(frame, { lengthBytes, codec: "avc" })) {
    throw new EncoderError("unreadable", "a hole in a picture");
  }
  const kept: Uint8Array[] = [];
  let keptBytes = 0;
  let at = 0;
  while (at < frame.length) {
    const start = at + lengthBytes;
    const size = readSize(frame.subarray(at, start));
    const end = start + size;
    if (start > frame.length || end > frame.length) {
      throw new EncoderError("unreadable", "a frame is cut off");
    }
    if (size > 0 && PICTURE_UNITS.has(frame[start]! & TYPE_BITS)) {
      kept.push(frame.subarray(at, end));
      keptBytes += end - at;
    }
    at = end;
  }
  if (keptBytes === frame.length) {
    return frame;
  }
  const result = new Uint8Array(keptBytes);
  let position = 0;
  for (const unit of kept) {
    result.set(unit, position);
    position += unit.length;
  }
  return result;
}

function readSize(bytes: Uint8Array): number {
  return bytes.reduce((sum, byte) => sum * 256 + byte, 0);
}

export interface UnitFormat {
  lengthBytes: number;
  codec: UnitCodec;
}

/**
 * Whether zeros stand where data was lost, as after a broken download or on a bad memory card.
 * Zeros after the last unit are padding, and zeros in a camera's own notes cost no picture.
 */
export function hasHole(frame: Uint8Array, format: UnitFormat): boolean {
  const { lengthBytes, codec } = format;
  let at = 0;
  let zeros = 0;
  while (at < frame.length) {
    const start = at + lengthBytes;
    const size = readSize(frame.subarray(at, start));
    at = start + size;
    if (size === 0) {
      zeros += lengthBytes;
      continue;
    }
    const isLost = isPictureUnit(frame[start], codec) && hasZeroRun(frame.subarray(start, at));
    if (isLost || zeros >= HOLE_BYTES) {
      return true;
    }
    zeros = 0;
  }
  return frame.length > 0 && zeros >= frame.length;
}

function isPictureUnit(head: number | undefined, codec: UnitCodec): boolean {
  if (head === undefined) {
    return false;
  }
  return codec === "avc"
    ? PICTURE_UNITS.has(head & TYPE_BITS)
    : ((head >> 1) & 0x3f) <= LAST_HEVC_PICTURE_UNIT;
}

function hasZeroRun(data: Uint8Array): boolean {
  // Every run this long covers one of the places looked at.
  for (let at = HOLE_BYTES - 1; at < data.length; at += HOLE_BYTES) {
    if (data[at] === 0 && zerosAround(data, { at }) >= HOLE_BYTES) {
      return true;
    }
  }
  return false;
}

interface ZerosAroundOptions {
  at: number;
}

function zerosAround(data: Uint8Array, options: ZerosAroundOptions): number {
  const { at } = options;
  let start = at;
  while (start > 0 && data[start - 1] === 0) {
    start -= 1;
  }
  let end = at + 1;
  while (end < data.length && data[end] === 0) {
    end += 1;
  }
  return end - start;
}

import { EncoderError } from "../encoder-error";

/** H.264 unit types that a decoder needs: slices, parameter sets and the start of a picture. */
const PICTURE_UNITS: ReadonlySet<number> = new Set([1, 2, 3, 4, 5, 7, 8, 9]);
/** Coded pictures never hold more than two zero bytes in a row, but some cameras pad their end. */
const HOLE_BYTES = 512;
const TYPE_BITS = 0x1f;
/** Where the `avcC` record says how long the length before each unit is. */
const LENGTH_SIZE_AT = 4;

export function nalLengthBytes(description: AllowSharedBufferSource | undefined): number {
  if (!description) {
    throw new EncoderError("unsupported-source", "no H.264 setup record");
  }
  const record = ArrayBuffer.isView(description)
    ? new Uint8Array(description.buffer, description.byteOffset, description.byteLength)
    : new Uint8Array(description);
  return ((record[LENGTH_SIZE_AT] ?? 0) & 3) + 1;
}

/**
 * Leaves out units that carry no picture. Cameras put text there, such as the place, the camera
 * and captions, and a copied frame would carry it along.
 */
export function keepPicture(frame: Uint8Array, lengthBytes: number): Uint8Array {
  const kept: Uint8Array[] = [];
  let keptBytes = 0;
  let at = 0;
  while (at < frame.length) {
    const start = at + lengthBytes;
    const size = frame.subarray(at, start).reduce((sum, byte) => sum * 256 + byte, 0);
    const end = start + size;
    if (start > frame.length || end > frame.length) {
      throw new EncoderError("unreadable", "a frame is cut off");
    }
    if (hasHole(frame.subarray(start, end))) {
      throw new EncoderError("unreadable", "a hole in a picture");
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

/** Whether zeros stand where data was lost, as after a broken download or on a bad memory card. */
export function hasHole(data: Uint8Array): boolean {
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

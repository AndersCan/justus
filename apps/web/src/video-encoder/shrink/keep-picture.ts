import { EncoderError } from "../encoder-error";

/** H.264 unit types that a decoder needs: slices, parameter sets and the start of a picture. */
const PICTURE_UNITS: ReadonlySet<number> = new Set([1, 2, 3, 4, 5, 7, 8, 9]);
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

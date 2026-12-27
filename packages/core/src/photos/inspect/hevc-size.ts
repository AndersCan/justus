import { readU16, readU8 } from "../../video/mp4/byte-fields";

export interface CodedSize {
  width: number;
  height: number;
}

const CONFIG_BYTES = 23;
const SEQUENCE_HEADER = 33;
const UNIT_HEADER_BYTES = 2;

/**
 * The size an HEVC decoder will use, from the sequence headers in an hvcC box (ISO 14496-15).
 * The largest one counts when there are several. undefined when there is none or one is damaged.
 */
export function readHevcSize(config: Uint8Array): CodedSize | undefined {
  let largest: CodedSize | undefined;
  let cursor = CONFIG_BYTES;
  for (let lists = readU8(config, 22); lists > 0; lists -= 1) {
    const type = readU8(config, cursor) & 63;
    const count = readU16(config, cursor + 1);
    cursor += 3;
    for (let index = 0; index < count; index += 1) {
      const start = cursor + 2;
      cursor = start + readU16(config, cursor);
      if (cursor > config.length) return undefined;
      if (type !== SEQUENCE_HEADER) continue;
      const size = readSequenceSize(config.subarray(start + UNIT_HEADER_BYTES, cursor));
      if (size === undefined) return undefined;
      const isLarger =
        largest === undefined || size.width * size.height > largest.width * largest.height;
      if (isLarger) largest = size;
    }
  }
  return largest;
}

/** H.265, 7.3.2.2. */
function readSequenceSize(unit: Uint8Array): CodedSize | undefined {
  const bits = createBitReader(withoutGuardBytes(unit));
  bits.skip(4);
  const extraLayers = bits.take(3);
  bits.skip(1 + 88 + 8);
  let layerBits = 0;
  for (let layer = 0; layer < extraLayers; layer += 1) {
    if (bits.take(1) === 1) layerBits += 88;
    if (bits.take(1) === 1) layerBits += 8;
  }
  if (extraLayers > 0) bits.skip(2 * (8 - extraLayers));
  bits.skip(layerBits);
  bits.takeCount();
  const colourFormat = bits.takeCount();
  if (colourFormat === 3) bits.skip(1);
  const width = bits.takeCount();
  const height = bits.takeCount();
  const isRead = !bits.isPastEnd() && width > 0 && height > 0;
  return isRead ? { width, height } : undefined;
}

/** Two zero bytes are followed by a 3 that is not part of the data. */
function withoutGuardBytes(unit: Uint8Array): Uint8Array {
  const kept: number[] = [];
  let zeros = 0;
  for (const byte of unit) {
    const isGuard = zeros >= 2 && byte === 3;
    if (!isGuard) kept.push(byte);
    zeros = byte === 0 ? zeros + 1 : 0;
  }
  return Uint8Array.from(kept);
}

interface BitReader {
  take(count: number): number;
  /** An Exp-Golomb number, ue(v). */
  takeCount(): number;
  skip(count: number): void;
  isPastEnd(): boolean;
}

function createBitReader(bytes: Uint8Array): BitReader {
  let position = 0;

  function take(count: number): number {
    let number = 0;
    for (let index = 0; index < count; index += 1) {
      const bit = (readU8(bytes, position >> 3) >> (7 - (position & 7))) & 1;
      number = number * 2 + bit;
      position += 1;
    }
    return number;
  }

  function takeCount(): number {
    let zeros = 0;
    while (zeros < 32 && take(1) === 0) zeros += 1;
    return 2 ** zeros - 1 + take(zeros);
  }

  function skip(count: number): void {
    position += count;
  }

  return { take, takeCount, skip, isPastEnd: () => position > bytes.length * 8 };
}

import { readU8 } from "../mp4/byte-fields";

/** Reads a bitstream most significant bit first. Reads past the end yield 0 bits and set overran(). */
export interface BitReader {
  /** Reads count bits (0 to 32) as an unsigned number. Any other count returns 0 and sets overran(). */
  readBits(count: number): number;
  /** Reads an unsigned Exp-Golomb code, ue(v). */
  readUnsigned(): number;
  /** Reads a signed Exp-Golomb code, se(v). */
  readSigned(): number;
  /** Bits not read yet. */
  bitsLeft(): number;
  /** True after a read went past the end, or a code had more than 32 leading zeros. */
  overran(): boolean;
}

const BITS_PER_BYTE = 8;
const MAX_BITS_PER_READ = 32;
const MAX_LEADING_ZEROS = 32;

/** Creates a reader over bytes. The bytes are not copied, so they must not change while reading. */
export function createBitReader(bytes: Uint8Array): BitReader {
  const totalBits = bytes.length * BITS_PER_BYTE;
  let position = 0;
  let overrunFlag = false;

  function readOneBit(): number {
    position += 1;
    if (position > totalBits) {
      overrunFlag = true;
      return 0;
    }
    const bitIndex = position - 1;
    const byte = readU8(bytes, Math.floor(bitIndex / BITS_PER_BYTE));
    const shift = BITS_PER_BYTE - 1 - (bitIndex % BITS_PER_BYTE);
    return (byte >> shift) & 1;
  }

  function readBits(count: number): number {
    const isWholeNumber = Math.floor(count) === count;
    const isInRange = count >= 0 && count <= MAX_BITS_PER_READ;
    const isValid = isWholeNumber && isInRange;
    if (!isValid) {
      overrunFlag = true;
      return 0;
    }
    if (count > bitsLeft()) {
      overrunFlag = true;
      position += count;
      return 0;
    }
    let decodedBits = 0;
    for (let index = 0; index < count; index += 1) {
      decodedBits = decodedBits * 2 + readOneBit();
    }
    return decodedBits;
  }

  function hasRunPastEnd(): boolean {
    return position > totalBits;
  }

  function readUnsigned(): number {
    let leadingZeros = 0;
    while (readOneBit() === 0) {
      if (hasRunPastEnd()) {
        return 0;
      }
      leadingZeros += 1;
      if (leadingZeros > MAX_LEADING_ZEROS) {
        overrunFlag = true;
        return 0;
      }
    }
    const suffix = readBits(leadingZeros);
    if (hasRunPastEnd()) {
      return 0;
    }
    return 2 ** leadingZeros - 1 + suffix;
  }

  function readSigned(): number {
    const codeNumber = readUnsigned();
    const isOdd = codeNumber % 2 === 1;
    const magnitude = Math.floor((codeNumber + 1) / 2);
    return isOdd ? magnitude : 0 - magnitude;
  }

  function bitsLeft(): number {
    return Math.max(0, totalBits - position);
  }

  function hasOverran(): boolean {
    return overrunFlag;
  }

  return { readBits, readUnsigned, readSigned, bitsLeft, overran: hasOverran };
}

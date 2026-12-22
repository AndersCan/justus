/** Reads one byte. Offsets outside the array read as 0, so callers never see NaN. */
export function readU8(bytes: Uint8Array, offset: number): number {
  if (offset < 0 || offset >= bytes.length) {
    return 0;
  }
  return bytes[offset] ?? 0;
}

/** Reads a 16-bit big-endian unsigned integer. */
export function readU16(bytes: Uint8Array, offset: number): number {
  return readU8(bytes, offset) * 256 + readU8(bytes, offset + 1);
}

/** Reads a 32-bit big-endian unsigned integer. */
export function readU32(bytes: Uint8Array, offset: number): number {
  return readU16(bytes, offset) * 65536 + readU16(bytes, offset + 2);
}

/** Reads a 64-bit big-endian unsigned integer. undefined when it is above Number.MAX_SAFE_INTEGER. */
export function readU64(bytes: Uint8Array, offset: number): number | undefined {
  const high = readU32(bytes, offset);
  const low = readU32(bytes, offset + 4);
  if (high > MAX_SAFE_HIGH_WORD) {
    return undefined;
  }
  const combined = high * TWO_TO_THE_THIRTY_TWO + low;
  if (combined > Number.MAX_SAFE_INTEGER) {
    return undefined;
  }
  return combined;
}

/** Reads four bytes as a box type. Anything outside printable ASCII (and the copyright sign) becomes "?". */
export function readFourcc(bytes: Uint8Array, offset: number): string {
  let text = "";
  for (let index = 0; index < FOURCC_LENGTH; index += 1) {
    const code = readU8(bytes, offset + index);
    text += isPrintable(code) ? String.fromCharCode(code) : "?";
  }
  return text;
}

const FOURCC_LENGTH = 4;
const TWO_TO_THE_THIRTY_TWO = 4294967296;
// High words above this would take the 64-bit value past Number.MAX_SAFE_INTEGER.
const MAX_SAFE_HIGH_WORD = 0x1fffff;
const COPYRIGHT_SIGN = 0xa9;

function isPrintable(code: number): boolean {
  const isAsciiPrintable = code >= 0x20 && code <= 0x7e;
  return isAsciiPrintable || code === COPYRIGHT_SIGN;
}

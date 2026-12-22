import type { ReadBytes } from "./read-trim";

/** The first bytes of the two boxes a WebM or MKV file is made of. */
const FILE_HEAD = [0x1a, 0x45, 0xdf, 0xa3];
const SEGMENT = [0x18, 0x53, 0x80, 0x67];
const MAX_SIZE_BYTES = 8;
const BYTE_BITS = 8;

export interface IsCutWebmOptions {
  /** Of the file, in bytes. */
  size: number;
}

/**
 * Whether a WebM ends before its segment does. A recording made live does not say how long it is.
 * The length in its header proves nothing: it also counts how long the last picture stays.
 */
export async function isCutWebm(
  readBytes: ReadBytes,
  { size }: IsCutWebmOptions,
): Promise<boolean> {
  const head = await readBoxEnd(readBytes, { at: 0, size, id: FILE_HEAD });
  if (head === undefined) {
    return false;
  }
  const end = await readBoxEnd(readBytes, { at: head, size, id: SEGMENT });
  return end !== undefined && end > size;
}

interface ReadBoxEndOptions {
  at: number;
  size: number;
  id: readonly number[];
}

/** Where the box ends, or undefined when another one stands there or its length is left open. */
async function readBoxEnd(
  readBytes: ReadBytes,
  options: ReadBoxEndOptions,
): Promise<number | undefined> {
  const { at, size, id } = options;
  const wanted = Math.min(id.length + MAX_SIZE_BYTES, Math.max(0, size - at));
  const bytes = await readBytes(at, wanted);
  if (id.some((byte, index) => bytes[index] !== byte)) {
    return undefined;
  }
  const first = bytes[id.length] ?? 0;
  // The zero bits in front say how many bytes follow.
  const width = Math.clz32(first) - 23;
  const digits = bytes.subarray(id.length, id.length + width);
  if (width > MAX_SIZE_BYTES || digits.length < width) {
    return undefined;
  }
  const mask = 0xff >> width;
  const isOpen = (first & mask) === mask && digits.subarray(1).every((byte) => byte === 0xff);
  const length = digits
    .subarray(1)
    .reduce((sum, byte) => sum * 2 ** BYTE_BITS + byte, first & mask);
  return isOpen ? undefined : at + id.length + width + length;
}

import type { ReadBytes } from "@justus/core";

const HEAD_BYTES = 512;
/** The most tags of a TIFF that are looked at. A camera writes under a hundred. */
const MAX_TAGS = 1_000;
const TAG_BYTES = 12;
const DNG_VERSION_TAG = 50_706;

/**
 * The ending of a photo that Justus cannot open and other apps can, told from its bytes. Any other file is `.bin`: the
 * raw photos of most cameras are TIFFs too, so `.tif` would be a guess.
 */
export async function endingOfOther(read: ReadBytes): Promise<string> {
  const head = Buffer.from(await read(0, HEAD_BYTES));
  if (["GIF87a", "GIF89a"].includes(textAt(head, { at: 0, length: 6 }))) return ".gif";
  if (isAvif(head)) return ".avif";
  return (await isDng(head, { read })) ? ".dng" : ".bin";
}

interface TextOptions {
  at: number;
  length: number;
}

function textAt(bytes: Buffer, options: TextOptions): string {
  const { at, length } = options;
  return bytes.subarray(at, at + length).toString("utf8");
}

/** Its main brand or one of the others the file says it can be read as. */
function isAvif(head: Buffer): boolean {
  if (head.length < 16 || textAt(head, { at: 4, length: 4 }) !== "ftyp") return false;
  const brands = [textAt(head, { at: 8, length: 4 })];
  const end = Math.min(head.readUInt32BE(0), head.length);
  for (let at = 16; at + 4 <= end; at += 4) brands.push(textAt(head, { at, length: 4 }));
  return brands.includes("avif") || brands.includes("avis");
}

interface DngOptions {
  read: ReadBytes;
}

/** A TIFF with the tag that only a DNG has, in its first list. */
async function isDng(head: Buffer, options: DngOptions): Promise<boolean> {
  const { read } = options;
  const start = textAt(head, { at: 0, length: 4 });
  const isLittle = start === "II*\0";
  const isTiff = isLittle || start === "MM\0*";
  if (!isTiff || head.length < 8) return false;
  function numberAt(bytes: Buffer, { at }: { at: number }): number {
    return isLittle ? bytes.readUInt16LE(at) : bytes.readUInt16BE(at);
  }
  const listAt = isLittle ? head.readUInt32LE(4) : head.readUInt32BE(4);
  const counted = Buffer.from(await read(listAt, 2));
  if (counted.length < 2) return false;
  const count = Math.min(numberAt(counted, { at: 0 }), MAX_TAGS);
  const tags = Buffer.from(await read(listAt + 2, count * TAG_BYTES));
  for (let at = 0; at + TAG_BYTES <= tags.length; at += TAG_BYTES) {
    if (numberAt(tags, { at }) === DNG_VERSION_TAG) return true;
  }
  return false;
}

import { readU32 } from "../../video/mp4/byte-fields";
import type { HeaderReader } from "./header-reader";
import type { JpegPicture } from "./jpeg-picture";
import { latinText } from "./latin-text";

const NAME_BYTES = 32;
/** Behind the name stands the length of the whole block, then where this part belongs. */
const OFFSET_AT = NAME_BYTES + 4;
const HEAD_BYTES = OFFSET_AT + 4;

interface Part {
  offset: number;
  text: string;
}

/** The XMP blocks that were cut into parts (XMP part 3, 1.1.3.1), each joined again. A file may hold several. */
export async function readExtendedXmp(
  reader: HeaderReader,
  options: Pick<JpegPicture, "extendedXmp">,
): Promise<string[]> {
  const blocks = new Map<string, Part[]>();
  for (const { start, end } of options.extendedXmp) {
    const bytes = await reader.read(start, end - start);
    const name = latinText(bytes.subarray(0, NAME_BYTES));
    const parts = blocks.get(name) ?? [];
    parts.push({
      offset: readU32(bytes, OFFSET_AT),
      text: latinText(bytes.subarray(HEAD_BYTES)),
    });
    blocks.set(name, parts);
  }
  return [...blocks.values()].map(joinParts);
}

function joinParts(parts: readonly Part[]): string {
  let block = "";
  for (const { text } of parts.toSorted((one, other) => one.offset - other.offset)) block += text;
  return block;
}

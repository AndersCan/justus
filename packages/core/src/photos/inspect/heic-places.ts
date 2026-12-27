import { readU16, readU32, readU64, readU8 } from "../../video/mp4/byte-fields";

/** Where the first piece of an item's data is. */
export interface ItemPlace {
  /** "inline" counts from the start of the idat box, "file" from the start of the file. */
  from: "file" | "inline" | "elsewhere";
  offset: number;
  /** Pieces the data is cut into. */
  pieces: number;
}

/** Reads an iloc box (ISO 14496-12, 8.11.3). undefined when it runs past its end. */
export function readItemPlaces(iloc: Uint8Array): Map<number, ItemPlace> | undefined {
  const places = new Map<number, ItemPlace>();
  if (iloc.length === 0) return places;
  const version = readU8(iloc, 0);
  const offsetBytes = readU8(iloc, 4) >> 4;
  const lengthBytes = readU8(iloc, 4) & 15;
  const baseBytes = readU8(iloc, 5) >> 4;
  const indexBytes = version === 0 ? 0 : readU8(iloc, 5) & 15;
  const hasWideIds = version >= 2;
  const idBytes = hasWideIds ? 4 : 2;
  const pieceBytes = indexBytes + offsetBytes + lengthBytes;
  const count = hasWideIds ? readU32(iloc, 6) : readU16(iloc, 6);
  let cursor = 6 + idBytes;
  for (let left = count; left > 0; left -= 1) {
    const id = hasWideIds ? readU32(iloc, cursor) : readU16(iloc, cursor);
    cursor += idBytes;
    const method = version === 0 ? 0 : readU16(iloc, cursor) & 15;
    cursor += version === 0 ? 2 : 4;
    const base = readSized(iloc, { offset: cursor, bytes: baseBytes });
    cursor += baseBytes;
    const pieces = readU16(iloc, cursor);
    cursor += 2;
    const first = readSized(iloc, { offset: cursor + indexBytes, bytes: offsetBytes });
    cursor += pieces * pieceBytes;
    if (cursor > iloc.length || places.has(id)) return undefined;
    places.set(id, { from: placeKind(method), offset: base + first, pieces });
  }
  return places;
}

function placeKind(method: number): ItemPlace["from"] {
  if (method === 0) return "file";
  return method === 1 ? "inline" : "elsewhere";
}

interface ReadSizedOptions {
  offset: number;
  bytes: number;
}

/** The format allows fields of 0, 4 or 8 bytes. */
function readSized(source: Uint8Array, options: ReadSizedOptions): number {
  if (options.bytes === 4) return readU32(source, options.offset);
  if (options.bytes === 8) return readU64(source, options.offset) ?? Number.MAX_SAFE_INTEGER;
  return 0;
}

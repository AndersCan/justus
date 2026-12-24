import { expect, test } from "vite-plus/test";
import type { JobWriter } from "../shrink/shrink-job";
import { closeGap } from "./close-gap";

const HEADER_BYTES = 8;
const GAP_BYTES = 40;
/** Longer than one read of the move, so a piece at the seam is checked too. */
const MEDIA = Uint8Array.from({ length: 3_000_000 }, (_, index) => index % 251);

function box(type: string, ...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const payload = Buffer.concat(parts);
  const header = Buffer.alloc(HEADER_BYTES);
  header.writeUInt32BE(HEADER_BYTES + payload.length);
  header.write(type, 4, "latin1");
  return Uint8Array.from(Buffer.concat([header, payload]));
}

/** Version and flags, the count, and the places. */
function shortPlaces(...places: number[]): Uint8Array {
  const table = Buffer.alloc(HEADER_BYTES + places.length * 4);
  table.writeUInt32BE(places.length, 4);
  for (const [index, place] of places.entries()) {
    table.writeUInt32BE(place, HEADER_BYTES + index * 4);
  }
  return box("stco", table);
}

function longPlaces(...places: number[]): Uint8Array {
  const table = Buffer.alloc(HEADER_BYTES + places.length * 8);
  table.writeUInt32BE(places.length, 4);
  for (const [index, place] of places.entries()) {
    table.writeBigUInt64BE(BigInt(place), HEADER_BYTES + index * 8);
  }
  return box("co64", table);
}

function indexOf(...tables: Uint8Array[]): Uint8Array {
  const tracks = tables.map((table) =>
    box("trak", box("mdia", box("minf", box("stbl", box("stsd"), table)))),
  );
  return box("moov", box("mvhd", new Uint8Array(4)), ...tracks);
}

function memoryFile(content: Uint8Array) {
  let bytes = Uint8Array.from(content);
  const writer: JobWriter = {
    read: (position, length) => bytes.slice(position, position + length),
    write: (data, position) => bytes.set(data, position),
    truncate: (size) => {
      bytes = bytes.slice(0, size);
    },
    close: () => undefined,
  };
  return { writer, read: () => Buffer.from(bytes) };
}

test("takes the empty box out and points every chunk at its new place", () => {
  const start = box("ftyp", new Uint8Array(4));
  const media = box("mdat", MEDIA);
  const gap = box("free", new Uint8Array(GAP_BYTES - HEADER_BYTES));
  const file = memoryFile(
    Buffer.concat([start, indexOf(shortPlaces(5000, 6000), longPlaces(7000)), gap, media]),
  );
  closeGap(file.writer);
  const expected = Buffer.concat([
    start,
    indexOf(shortPlaces(5000 - GAP_BYTES, 6000 - GAP_BYTES), longPlaces(7000 - GAP_BYTES)),
    media,
  ]);
  expect(file.read().equals(expected)).toBe(true);
});

test.each([
  ["a file without an empty box", [indexOf(shortPlaces(99)), box("mdat", new Uint8Array(4))]],
  ["an empty box before the index", [box("free"), indexOf(shortPlaces(99)), box("mdat")]],
  ["a file that ends early", [indexOf(shortPlaces(99)), box("free"), new Uint8Array(3)]],
])("leaves %s alone", (_name, boxes) => {
  const content = Buffer.concat(boxes);
  const file = memoryFile(content);
  closeGap(file.writer);
  expect(file.read().equals(content)).toBe(true);
});

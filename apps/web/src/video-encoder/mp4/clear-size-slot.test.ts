import { expect, test } from "vite-plus/test";
import { clearSizeSlot } from "./clear-size-slot";
import type { JobWriter } from "../shrink/shrink-job";

function box(type: string, options: { size: number; payload: number[] }): number[] {
  const size = [24, 16, 8, 0].map((shift) => (options.size >>> shift) & 0xff);
  return [...size, ...Array.from(type, (letter) => letter.charCodeAt(0)), ...options.payload];
}

function memoryFile(content: number[]): JobWriter & { bytes: Uint8Array } {
  const bytes = Uint8Array.from(content);
  return {
    bytes,
    read: (position, length) => bytes.slice(position, position + length),
    write: (data, position) => bytes.set(data, position),
    truncate: () => undefined,
    close: () => undefined,
  };
}

const start = box("ftyp", { size: 12, payload: [1, 2, 3, 4] });
const placeholder = [0, 0, 0, 0, 0, 0, 0, 16];

test("clears the placeholder in front of the first sample", () => {
  const file = memoryFile([
    ...start,
    ...box("mdat", { size: 18, payload: [...placeholder, 9, 9] }),
  ]);
  clearSizeSlot(file);
  const expected = [
    ...start,
    ...box("mdat", { size: 18, payload: [0, 0, 0, 0, 0, 0, 0, 0, 9, 9] }),
  ];
  expect([...file.bytes]).toEqual(expected);
});

test.each([
  ["samples that start at once", box("mdat", { size: 16, payload: [0, 0, 0, 4, 1, 2, 3, 4] })],
  ["a 64-bit size", box("mdat", { size: 1, payload: placeholder })],
  ["no media box", []],
])("leaves %s alone", (_name, media) => {
  const content = [...start, ...media];
  const file = memoryFile(content);
  clearSizeSlot(file);
  expect([...file.bytes]).toEqual(content);
});

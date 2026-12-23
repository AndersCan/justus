import { expect, test } from "vite-plus/test";
import { isCutWebm } from "./is-cut-webm";

const HEAD = [0x1a, 0x45, 0xdf, 0xa3, 0x82, 1, 2];
const SEGMENT = [0x18, 0x53, 0x80, 0x67];

function isCut(...bytes: number[]): Promise<boolean> {
  const file = Uint8Array.from(bytes);
  return isCutWebm((start, length) => Promise.resolve(file.slice(start, start + length)), {
    size: file.length,
  });
}

test("a WebM that ends inside its segment is cut", async () => {
  expect(await isCut(...HEAD, ...SEGMENT, 0x84, 1, 2, 3, 4)).toBe(false);
  expect(await isCut(...HEAD, ...SEGMENT, 0x84, 1, 2, 3)).toBe(true);
  expect(await isCut(...HEAD, ...SEGMENT, 0x40, 4, 1, 2, 3)).toBe(true);
});

test("a live recording and another format are not cut", async () => {
  const open = [0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff];
  expect(await isCut(...HEAD, ...SEGMENT, ...open, 1)).toBe(false);
  expect(await isCut(...HEAD, ...SEGMENT, 0xff, 1)).toBe(false);
  expect(await isCut(0, 0, 0, 8, 0x66, 0x74, 0x79, 0x70)).toBe(false);
});

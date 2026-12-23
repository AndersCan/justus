import { describe, expect, it } from "vite-plus/test";
import { outside, type BlobRange } from "./outside-range.ts";

const cases: Array<[string, BlobRange, BlobRange[], BlobRange[]]> = [
  ["no live range: the whole range", [10, 20], [], [[10, 20]]],
  ["live range after it: the whole range", [10, 20], [[20, 30]], [[10, 20]]],
  ["live range before it: the whole range", [10, 20], [[0, 10]], [[10, 20]]],
  ["live range covers it: nothing", [10, 20], [[0, 30]], []],
  [
    "live range inside it: both sides",
    [10, 20],
    [[12, 15]],
    [
      [10, 12],
      [15, 20],
    ],
  ],
  ["live range over the start", [10, 20], [[5, 12]], [[12, 20]]],
  ["live range over the end", [10, 20], [[18, 25]], [[10, 18]]],
  [
    "two live ranges with a gap",
    [0, 10],
    [
      [6, 8],
      [2, 4],
    ],
    [
      [0, 2],
      [4, 6],
      [8, 10],
    ],
  ],
  [
    "overlapping live ranges",
    [0, 10],
    [
      [2, 6],
      [4, 8],
    ],
    [
      [0, 2],
      [8, 10],
    ],
  ],
  [
    "unsorted live ranges",
    [0, 10],
    [
      [5, 10],
      [0, 3],
    ],
    [[3, 5]],
  ],
  ["empty range: nothing", [5, 5], [], []],
  [
    "adjacent live range does not cut",
    [10, 20],
    [
      [0, 10],
      [20, 25],
    ],
    [[10, 20]],
  ],
];

describe("outside", () => {
  for (const [name, range, live, pieces] of cases) {
    it(name, () => {
      expect(outside(range, live)).toEqual(pieces);
    });
  }
});

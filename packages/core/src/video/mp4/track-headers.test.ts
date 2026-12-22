import { describe, expect, it } from "vite-plus/test";
import {
  parseEdit,
  parseMediaTimescale,
  parseMovieHeader,
  parseTrackHeader,
} from "./track-headers";

const UNIT = 0x10000;
const UNIT_W = 0x40000000;
const WIDTH = 0x00500000;
const HEIGHT = 0x00780000;
const IDENTITY = {
  cellA: UNIT,
  cellB: 0,
  cellC: 0,
  cellD: UNIT,
  perspectiveU: 0,
  perspectiveV: 0,
  perspectiveW: UNIT_W,
  shiftX: 0,
  shiftY: 0,
};

type Cells = typeof IDENTITY;
const ROT0: Partial<Cells> = {};
const ROT90: Partial<Cells> = { cellA: 0, cellB: UNIT, cellC: -UNIT, cellD: 0 };
const ROT180: Partial<Cells> = { cellA: -UNIT, cellD: -UNIT };
const ROT270: Partial<Cells> = { cellA: 0, cellB: -UNIT, cellC: UNIT, cellD: 0 };
const TURNS: Array<[number, Partial<Cells>]> = [
  [0, ROT0],
  [90, ROT90],
  [180, ROT180],
  [270, ROT270],
];
const BAD_MATRICES: Array<[string, Partial<Cells>]> = [
  ["mirrored", { cellA: -UNIT }],
  ["scaled", { cellA: 2 * UNIT, cellD: 2 * UNIT }],
  ["skewed", { cellB: 1 }],
  ["perspective u", { perspectiveU: 1 }],
  ["perspective v", { perspectiveV: 1 }],
  ["w wrong", { perspectiveW: 0 }],
];

function u32(value: number): number[] {
  return [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
}

function u16(value: number): number[] {
  return [(value >> 8) & 255, value & 255];
}

/** Only -1 (all ones) is used as a negative value here. */
function word64(value: number): number[] {
  if (value < 0) {
    return [255, 255, 255, 255, 255, 255, 255, 255];
  }
  return [...u32(Math.floor(value / 4294967296)), ...u32(value % 4294967296)];
}

function matrix(changes: Partial<Cells>): number[] {
  const cells = { ...IDENTITY, ...changes };
  return [
    cells.cellA,
    cells.cellB,
    cells.perspectiveU,
    cells.cellC,
    cells.cellD,
    cells.perspectiveV,
    cells.shiftX,
    cells.shiftY,
    cells.perspectiveW,
  ].flatMap(u32);
}

/** A zeroed payload of the given length with bytes written at offsets. */
function fill(length: number, writes: Record<number, number[]>): Uint8Array {
  const out = new Uint8Array(length);
  for (const [offset, values] of Object.entries(writes)) {
    out.set(values, Number(offset));
  }
  return out;
}

function resized(payload: Uint8Array, length: number): Uint8Array {
  const out = new Uint8Array(length);
  out.set(payload.subarray(0, length));
  return out;
}

function tkhd(version: number, changes: Partial<Cells> = {}): Uint8Array {
  const matrixOffset = version === 0 ? 40 : 52;
  return fill(version === 0 ? 84 : 96, {
    0: [version],
    [matrixOffset]: matrix(changes),
    [matrixOffset + 36]: [...u32(WIDTH), ...u32(HEIGHT)],
  });
}

interface Timed {
  version: number;
  timescale: number;
  duration?: number;
  changes?: Partial<Cells>;
}

function mvhd(build: Timed): Uint8Array {
  const isVersionZero = build.version === 0;
  return fill(isVersionZero ? 100 : 112, {
    0: [build.version],
    [isVersionZero ? 12 : 20]: u32(build.timescale),
    [isVersionZero ? 16 : 24]: isVersionZero
      ? u32(build.duration ?? 0)
      : word64(build.duration ?? 0),
    [isVersionZero ? 36 : 48]: matrix(build.changes ?? {}),
  });
}

function mdhd(build: Timed): Uint8Array {
  return fill(build.version === 0 ? 24 : 36, {
    0: [build.version],
    [build.version === 0 ? 12 : 20]: u32(build.timescale),
  });
}

/** Rows of [segment, media time, rate, rate fraction]. */
function elst(version: number, rows: number[][]): Uint8Array {
  const isWide = version === 1;
  const body = rows.flatMap(([segment, media, rate = 1, fraction = 0]) => [
    ...(isWide ? word64(segment) : u32(segment)),
    ...(isWide ? word64(media) : u32(media)),
    ...u16(rate),
    ...u16(fraction),
  ]);
  return new Uint8Array([version, 0, 0, 0, ...u32(rows.length), ...body]);
}

const OPTIONS = { firstOffset: 0, duration: 2000, timescale: 1000, movieTimescale: 1000 };
const NONE = { startMs: 0, endMs: 0, emptyMs: 0 };

describe("track header", () => {
  for (const [rotation, changes] of TURNS) {
    it(`reads ${rotation} degrees in both versions`, () => {
      expect(parseTrackHeader(tkhd(0, changes))).toEqual({ rotation, width: 80, height: 120 });
      expect(parseTrackHeader(tkhd(1, changes))?.rotation).toBe(rotation);
    });
  }
  for (const [name, changes] of BAD_MATRICES) {
    it(`${name} matrix has no rotation`, () => {
      expect(parseTrackHeader(tkhd(0, changes))).toEqual({
        rotation: undefined,
        width: 80,
        height: 120,
      });
    });
  }
  it("ignores translation", () => {
    expect(parseTrackHeader(tkhd(0, { ...ROT90, shiftX: 100 * UNIT, shiftY: 7 }))?.rotation).toBe(
      90,
    );
  });
  it("rejects version 2 and lengths off by one", () => {
    expect(parseTrackHeader(tkhd(2))).toBeUndefined();
    for (const length of [83, 85]) {
      expect(parseTrackHeader(resized(tkhd(0), length))).toBeUndefined();
    }
    for (const length of [95, 97]) {
      expect(parseTrackHeader(resized(tkhd(1), length))).toBeUndefined();
    }
  });
});

describe("movie and media headers", () => {
  it("reads timescale and rotation in versions 0 and 1", () => {
    expect(
      parseMovieHeader(mvhd({ version: 0, timescale: 1000, duration: 2000, changes: ROT90 })),
    ).toEqual({ timescale: 1000, rotation: 90, durationMs: 2000 });
    expect(parseMovieHeader(mvhd({ version: 1, timescale: 600, duration: 1200 }))).toEqual({
      timescale: 600,
      rotation: 0,
      durationMs: 2000,
    });
    expect(parseMediaTimescale(mdhd({ version: 0, timescale: 48000 }))).toBe(48000);
    expect(parseMediaTimescale(mdhd({ version: 1, timescale: 90000 }))).toBe(90000);
  });
  it("rejects timescale 0, version 2 and lengths off by one", () => {
    expect(parseMovieHeader(mvhd({ version: 0, timescale: 0 }))).toBeUndefined();
    expect(parseMediaTimescale(mdhd({ version: 1, timescale: 0 }))).toBeUndefined();
    expect(parseMovieHeader(mvhd({ version: 2, timescale: 1000 }))).toBeUndefined();
    expect(parseMediaTimescale(mdhd({ version: 2, timescale: 1000 }))).toBeUndefined();
    for (const length of [99, 101]) {
      expect(
        parseMovieHeader(resized(mvhd({ version: 0, timescale: 1000 }), length)),
      ).toBeUndefined();
    }
    for (const length of [111, 113]) {
      expect(
        parseMovieHeader(resized(mvhd({ version: 1, timescale: 1000 }), length)),
      ).toBeUndefined();
    }
    for (const length of [23, 25]) {
      expect(
        parseMediaTimescale(resized(mdhd({ version: 0, timescale: 1000 }), length)),
      ).toBeUndefined();
    }
  });
});

describe("edit list", () => {
  it("hides nothing when absent or empty", () => {
    expect(parseEdit(undefined, OPTIONS)).toEqual(NONE);
    expect(parseEdit(elst(0, []), OPTIONS)).toEqual(NONE);
    expect(parseEdit(elst(1, []), OPTIONS)).toEqual(NONE);
  });
  it("plain edit hides nothing", () => {
    expect(parseEdit(elst(0, [[2000, 0]]), OPTIONS)).toEqual(NONE);
  });
  it("reads a leading empty edit", () => {
    expect(
      parseEdit(
        elst(0, [
          [500, -1],
          [2000, 0],
        ]),
        OPTIONS,
      ),
    ).toEqual({ startMs: 0, endMs: 0, emptyMs: 500 });
  });
  it("reads a 64-bit all-ones media time as an empty edit", () => {
    expect(
      parseEdit(
        elst(1, [
          [500, -1],
          [2000, 0],
        ]),
        OPTIONS,
      ),
    ).toEqual({ startMs: 0, endMs: 0, emptyMs: 500 });
  });
  it("two real edits and rate 2 are complex", () => {
    expect(
      parseEdit(
        elst(0, [
          [1000, 0],
          [1000, 1000],
        ]),
        OPTIONS,
      ),
    ).toBe("complex");
    expect(parseEdit(elst(0, [[2000, 0, 2]]), OPTIONS)).toBe("complex");
  });
  it("reads trimmed start and trimmed end", () => {
    expect(parseEdit(elst(0, [[1500, 500]]), OPTIONS)).toEqual({
      startMs: 500,
      endMs: 0,
      emptyMs: 0,
    });
    expect(parseEdit(elst(0, [[1000, 0]]), OPTIONS)).toEqual({
      startMs: 0,
      endMs: 1000,
      emptyMs: 0,
    });
  });
  it("segment 0 hides the track end to its full length", () => {
    expect(parseEdit(elst(0, [[0, 500]]), OPTIONS)).toEqual({
      startMs: 500,
      endMs: 1500,
      emptyMs: 0,
    });
  });
  it("negative first offset shifts start and clamps end at 0", () => {
    expect(parseEdit(elst(0, [[2000, 0]]), { ...OPTIONS, firstOffset: -500 })).toEqual({
      startMs: 500,
      endMs: 0,
      emptyMs: 0,
    });
  });
  it("rejects version 2, lengths off by one and timescale 0", () => {
    expect(parseEdit(elst(2, [[2000, 0]]), OPTIONS)).toBeUndefined();
    expect(parseEdit(resized(elst(0, [[2000, 0]]), 19), OPTIONS)).toBeUndefined();
    expect(parseEdit(resized(elst(0, [[2000, 0]]), 21), OPTIONS)).toBeUndefined();
    expect(parseEdit(elst(0, [[2000, 0]]), { ...OPTIONS, timescale: 0 })).toBeUndefined();
  });
  it("entry count 4294967295 is rejected before any entry is read", () => {
    expect(parseEdit(new Uint8Array([0, 0, 0, 0, 255, 255, 255, 255]), OPTIONS)).toBeUndefined();
  });
  it("64-bit entries: plain edit hides nothing, segment past 2^53 is undefined", () => {
    expect(parseEdit(elst(1, [[2000, 0]]), OPTIONS)).toEqual(NONE);
    expect(parseEdit(elst(1, [[2 ** 53, 0]]), OPTIONS)).toBeUndefined();
  });
});

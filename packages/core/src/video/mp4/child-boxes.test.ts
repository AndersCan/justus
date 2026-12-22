import { describe, expect, it } from "vite-plus/test";
import { readFourcc, readU16, readU32, readU64 } from "./byte-fields";
import { childBoxes } from "./child-boxes";

interface BoxBytesOptions {
  body: number[];
}

interface TypesOfOptions {
  remaining: number;
}

interface LargeBoxOptions {
  low: number;
  body: number[];
}

function sizeBytes(size: number): number[] {
  return [(size >>> 24) & 255, (size >>> 16) & 255, (size >>> 8) & 255, size & 255];
}

function asciiBytes(text: string): number[] {
  return [...text].map((letter) => letter.charCodeAt(0));
}

function boxBytes(type: string, options: BoxBytesOptions): number[] {
  return [...sizeBytes(8 + options.body.length), ...asciiBytes(type), ...options.body];
}

function largeBoxBytes(high: number, options: LargeBoxOptions): number[] {
  return [
    0,
    0,
    0,
    1,
    ...asciiBytes("mdat"),
    ...sizeBytes(high),
    ...sizeBytes(options.low),
    ...options.body,
  ];
}

function typesOf(bytes: number[], options: TypesOfOptions): string[] | undefined {
  const boxes = childBoxes(Uint8Array.from(bytes), { budget: { remaining: options.remaining } });
  return boxes?.map((box) => box.type);
}

describe("childBoxes", () => {
  it("splits bytes that tile exactly and keeps payload views", () => {
    const bytes = [...boxBytes("mvhd", { body: [1, 2] }), ...boxBytes("trak", { body: [3] })];
    const boxes = childBoxes(Uint8Array.from(bytes), { budget: { remaining: 5 } });
    expect(boxes?.map((box) => [box.type, [...box.payload]])).toStrictEqual([
      ["mvhd", [1, 2]],
      ["trak", [3]],
    ]);
    expect(typesOf([], { remaining: 1 })).toStrictEqual([]);
  });

  it("rejects a cut header", () => {
    expect(typesOf([0, 0, 0], { remaining: 5 })).toBeUndefined();
    const tail = [...boxBytes("free", { body: [] }), 0, 0, 0];
    expect(typesOf(tail, { remaining: 5 })).toBeUndefined();
  });

  it("rejects size below the header, size 0 and size past the end", () => {
    const tooSmall = [...sizeBytes(7), ...asciiBytes("abcd")];
    const zero = [...sizeBytes(0), ...asciiBytes("abcd")];
    const pastEnd = [...sizeBytes(20), ...asciiBytes("free"), 1, 2, 3, 4];
    expect(typesOf(tooSmall, { remaining: 5 })).toBeUndefined();
    expect(typesOf(zero, { remaining: 5 })).toBeUndefined();
    expect(typesOf(pastEnd, { remaining: 5 })).toBeUndefined();
  });

  it("accepts exactly four zero bytes at the end only", () => {
    const terminated = [...boxBytes("free", { body: [] }), 0, 0, 0, 0];
    const notZero = [...boxBytes("free", { body: [] }), 0, 0, 0, 1];
    expect(typesOf(terminated, { remaining: 5 })).toStrictEqual(["free"]);
    expect(typesOf(notZero, { remaining: 5 })).toBeUndefined();
  });

  it("rejects 1 to 7 trailing bytes that are not a terminator", () => {
    for (const count of [1, 2, 3, 5, 6, 7]) {
      const tail = new Array<number>(count).fill(0);
      expect(
        typesOf([...boxBytes("free", { body: [] }), ...tail], { remaining: 5 }),
      ).toBeUndefined();
    }
  });

  it("reads 64-bit sizes that are good, too small or above 2^53", () => {
    const good = largeBoxBytes(0, { low: 20, body: [9, 9, 9, 9] });
    const boxes = childBoxes(Uint8Array.from(good), { budget: { remaining: 1 } });
    expect(boxes?.map((box) => [...box.payload])).toStrictEqual([[9, 9, 9, 9]]);
    const tooSmall = largeBoxBytes(0, { low: 15, body: [9, 9, 9, 9] });
    expect(typesOf(tooSmall, { remaining: 1 })).toBeUndefined();
    const aboveSafe = largeBoxBytes(0x200000, { low: 0, body: [9, 9, 9, 9] });
    expect(typesOf(aboveSafe, { remaining: 1 })).toBeUndefined();
  });

  it("stops when the shared budget runs out", () => {
    const bytes = [...boxBytes("aaaa", { body: [] }), ...boxBytes("bbbb", { body: [] })];
    expect(typesOf(bytes, { remaining: 2 })).toStrictEqual(["aaaa", "bbbb"]);
    expect(typesOf(bytes, { remaining: 1 })).toBeUndefined();
    expect(typesOf(bytes, { remaining: 0 })).toBeUndefined();
  });
});

describe("byte fields", () => {
  it("reads big-endian integers", () => {
    expect(readU16(Uint8Array.from([1, 2]), 0)).toBe(258);
    expect(readU32(Uint8Array.from([0, 0, 1, 0]), 0)).toBe(256);
    expect(readU64(Uint8Array.from([0, 0, 0, 1, 0, 0, 0, 0]), 0)).toBe(2 ** 32);
  });

  it("returns undefined for 64-bit values above the safe integer range", () => {
    const aboveSafe = Uint8Array.from([0, 0x20, 0, 0, 0, 0, 0, 0]);
    expect(readU64(aboveSafe, 0)).toBeUndefined();
    const maxSafe = Uint8Array.from([0, 0x1f, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);
    expect(readU64(maxSafe, 0)).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("reads out of range bytes as 0 and never NaN", () => {
    expect(readU32(new Uint8Array(0), 0)).toBe(0);
    expect(readU16(Uint8Array.from([1]), 0)).toBe(256);
  });

  it("maps non-printable bytes in a fourcc to a question mark", () => {
    expect(readFourcc(Uint8Array.from([0x61, 0x7f, 0xa9, 0x20]), 0)).toBe("a?© ");
    expect(readFourcc(Uint8Array.from([0x61]), 0)).toBe("a???");
  });
});

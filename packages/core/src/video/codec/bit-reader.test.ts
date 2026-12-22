import { describe, expect, it } from "vite-plus/test";
import { createBitReader } from "./bit-reader";

function fromBits(bits: string): Uint8Array {
  const padded = bits.padEnd(Math.ceil(bits.length / 8) * 8, "0");
  const bytes = new Uint8Array(padded.length / 8);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(padded.slice(index * 8, index * 8 + 8), 2);
  }
  return bytes;
}

describe("exp-golomb codes", () => {
  it("decodes unsigned values 0, 1 and 2", () => {
    expect(createBitReader(fromBits("1")).readUnsigned()).toBe(0);
    expect(createBitReader(fromBits("010")).readUnsigned()).toBe(1);
    expect(createBitReader(fromBits("011")).readUnsigned()).toBe(2);
  });

  it("decodes signed values 1, -1 and 2", () => {
    expect(createBitReader(fromBits("010")).readSigned()).toBe(1);
    expect(createBitReader(fromBits("011")).readSigned()).toBe(-1);
    expect(createBitReader(fromBits("00100")).readSigned()).toBe(2);
  });

  it("accepts 32 leading zeros", () => {
    const zeros = "0".repeat(32);
    const reader = createBitReader(fromBits(`${zeros}1${zeros}`));
    expect(reader.readUnsigned()).toBe(4294967295);
    expect(reader.overran()).toBe(false);
  });

  it("overruns on 33 leading zeros", () => {
    const zeros = "0".repeat(33);
    const reader = createBitReader(fromBits(`${zeros}1`));
    expect(reader.readUnsigned()).toBe(0);
    expect(reader.overran()).toBe(true);
  });

  it("overruns on a code cut by the end of the bytes", () => {
    const reader = createBitReader(fromBits(""));
    expect(reader.readUnsigned()).toBe(0);
    expect(reader.overran()).toBe(true);
  });
});

describe("readBits", () => {
  it("reads 32 bits exactly", () => {
    const ones = "1".repeat(32);
    const middle = "0".repeat(30);
    const highAndLow = `1${middle}1`;
    expect(createBitReader(fromBits(ones)).readBits(32)).toBe(4294967295);
    expect(createBitReader(fromBits(highAndLow)).readBits(32)).toBe(2147483649);
  });

  it("returns 0 and overruns when a read goes past the end", () => {
    const reader = createBitReader(Uint8Array.from([0xff]));
    expect(reader.readBits(8)).toBe(255);
    expect(reader.bitsLeft()).toBe(0);
    expect(reader.readBits(1)).toBe(0);
    expect(reader.overran()).toBe(true);
  });

  it("returns 0 for a read longer than the bytes left", () => {
    const reader = createBitReader(Uint8Array.from([0xff]));
    expect(reader.readBits(3)).toBe(7);
    expect(reader.bitsLeft()).toBe(5);
    expect(reader.readBits(9)).toBe(0);
    expect(reader.overran()).toBe(true);
  });

  it("returns 0 and overruns for a count outside 0 to 32", () => {
    const reader = createBitReader(Uint8Array.from([0xff, 0xff, 0xff, 0xff, 0xff]));
    expect(reader.readBits(33)).toBe(0);
    expect(reader.overran()).toBe(true);
  });
});

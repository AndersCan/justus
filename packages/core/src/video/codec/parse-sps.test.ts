import { describe, expect, it } from "vite-plus/test";
import { parseSps, type SpsFacts } from "./parse-sps";

const SEED = 20261222;
const MUTATION_COUNT = 2000;

const SPS_FIXTURES: Record<string, string> = {
  high720: "6764001facd9405005bb011000000300100000030320f1831960",
  crop1080: "67640028acd940780227e5c044000003000400000300c83c60c658",
  high10: "676e001fa6cd9405005bb011000003000100000300320f183196",
  yuv422: "677a001fbcd9405005bb011000000300100000030320f1831960",
  interlaced: "67640020acd940500bbf2e0220000003002000000643e2c5b2c0",
  sar43: "6764001facd9405005bb0e1000000300100000030320f1831960",
  hdr: "676e001fa6cd9405005bb016e12201280000030008000003019078c18cb0",
};

function hexToBytes(hex: string): Uint8Array {
  const pairs = hex.match(/.{2}/g) ?? [];
  return Uint8Array.from(pairs, (pair: string) => Number.parseInt(pair, 16));
}

function createRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

function isSafe(facts: SpsFacts | undefined): boolean {
  if (facts === undefined) {
    return true;
  }
  const numbers = [
    facts.profile,
    facts.level,
    facts.bitDepth,
    facts.chromaFormat,
    facts.width,
    facts.height,
  ];
  return numbers.every((value: number) => Number.isFinite(value));
}

describe("parseSps", () => {
  it("reads the baseline 720p SPS", () => {
    expect(parseSps(hexToBytes(SPS_FIXTURES.high720))).toEqual<SpsFacts>({
      profile: 100,
      mainCompatible: false,
      level: 31,
      bitDepth: 8,
      chromaFormat: 1,
      interlaced: false,
      width: 1280,
      height: 720,
      squarePixels: true,
      fullRange: false,
      primaries: undefined,
      transfer: undefined,
      matrix: undefined,
    });
  });

  it("applies the frame crop to 1080p", () => {
    expect(parseSps(hexToBytes(SPS_FIXTURES.crop1080))).toEqual<SpsFacts>({
      profile: 100,
      mainCompatible: false,
      level: 40,
      bitDepth: 8,
      chromaFormat: 1,
      interlaced: false,
      width: 1920,
      height: 1080,
      squarePixels: true,
      fullRange: false,
      primaries: undefined,
      transfer: undefined,
      matrix: undefined,
    });
  });

  it("reads 10-bit High profile depth", () => {
    expect(parseSps(hexToBytes(SPS_FIXTURES.high10))).toEqual<SpsFacts>({
      profile: 110,
      mainCompatible: false,
      level: 31,
      bitDepth: 10,
      chromaFormat: 1,
      interlaced: false,
      width: 1280,
      height: 720,
      squarePixels: true,
      fullRange: false,
      primaries: undefined,
      transfer: undefined,
      matrix: undefined,
    });
  });

  it("reads 4:2:2 chroma format", () => {
    expect(parseSps(hexToBytes(SPS_FIXTURES.yuv422))).toEqual<SpsFacts>({
      profile: 122,
      mainCompatible: false,
      level: 31,
      bitDepth: 8,
      chromaFormat: 2,
      interlaced: false,
      width: 1280,
      height: 720,
      squarePixels: true,
      fullRange: false,
      primaries: undefined,
      transfer: undefined,
      matrix: undefined,
    });
  });

  it("reports interlaced coding with the field-doubled crop units", () => {
    expect(parseSps(hexToBytes(SPS_FIXTURES.interlaced))).toEqual<SpsFacts>({
      profile: 100,
      mainCompatible: false,
      level: 32,
      bitDepth: 8,
      chromaFormat: 1,
      interlaced: true,
      width: 1280,
      height: 720,
      squarePixels: true,
      fullRange: false,
      primaries: undefined,
      transfer: undefined,
      matrix: undefined,
    });
  });

  it("reports a non-square sample aspect ratio", () => {
    const facts = parseSps(hexToBytes(SPS_FIXTURES.sar43));
    expect(facts?.squarePixels).toBe(false);
  });

  it("reads the HDR colour description", () => {
    expect(parseSps(hexToBytes(SPS_FIXTURES.hdr))).toEqual<SpsFacts>({
      profile: 110,
      mainCompatible: false,
      level: 31,
      bitDepth: 10,
      chromaFormat: 1,
      interlaced: false,
      width: 1280,
      height: 720,
      squarePixels: true,
      fullRange: true,
      primaries: 9,
      transfer: 16,
      matrix: 9,
    });
  });

  it("returns undefined or finite numbers for every truncated prefix", () => {
    for (const hex of Object.values(SPS_FIXTURES)) {
      const bytes = hexToBytes(hex);
      for (let length = 0; length <= bytes.length; length += 1) {
        expect(isSafe(parseSps(bytes.subarray(0, length)))).toBe(true);
      }
    }
  });

  it("returns undefined or finite numbers for seeded single-byte changes", () => {
    const random = createRandom(SEED);
    const samples = Object.values(SPS_FIXTURES).map(hexToBytes);
    for (let count = 0; count < MUTATION_COUNT; count += 1) {
      const sample = samples[count % samples.length];
      const mutated = sample.slice();
      const index = Math.floor(random() * mutated.length);
      mutated[index] = Math.floor(random() * 256);
      expect(isSafe(parseSps(mutated))).toBe(true);
    }
  });
});

import { describe, expect, it } from "vite-plus/test";
import { fitsAsCopy } from "./copy-size";
import { VIDEO_LIMITS } from "./profiles";

describe("fitsAsCopy", () => {
  // Sizes of real clips and their copies.
  it.each([
    ["a compact MP4", 8_040_973, 8_038_733],
    ["Matroska", 7_562_804, 7_553_577],
  ])("keeps a copy of %s, whose index is larger", (_name, copyBytes, sourceBytes) => {
    expect(fitsAsCopy(copyBytes, { sourceBytes })).toBe(true);
  });

  it("allows a two-hundredth and 4 KiB more than the source, and not a byte over", () => {
    const most = 10_000_000 + 50_000 + 4096;
    expect(fitsAsCopy(most, { sourceBytes: 10_000_000 })).toBe(true);
    expect(fitsAsCopy(most + 1, { sourceBytes: 10_000_000 })).toBe(false);
  });

  it("refuses a copy with 84 kB of empty room in it", () => {
    expect(fitsAsCopy(7_636_091, { sourceBytes: 7_567_708 })).toBe(false);
  });

  it("keeps the upload limit, whatever the source", () => {
    const sourceBytes = VIDEO_LIMITS.bytes;
    expect(fitsAsCopy(VIDEO_LIMITS.bytes, { sourceBytes })).toBe(true);
    expect(fitsAsCopy(VIDEO_LIMITS.bytes + 1, { sourceBytes })).toBe(false);
  });

  it("refuses sizes that are not numbers", () => {
    expect(fitsAsCopy(Number.NaN, { sourceBytes: 100 })).toBe(false);
    expect(fitsAsCopy(100, { sourceBytes: Number.NaN })).toBe(false);
  });
});

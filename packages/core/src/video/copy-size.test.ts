import { describe, expect, it } from "vite-plus/test";
import { fitsAsCopy } from "./copy-size";
import { VIDEO_LIMITS } from "./profiles";

describe("fitsAsCopy", () => {
  // Measured: 30 s of H.264 and AAC copied out of a Matroska file, whose index is smaller than an MP4's.
  it("keeps a copy whose index takes more room than the one in its source", () => {
    expect(fitsAsCopy(7_566_457, { sourceBytes: 7_553_577 })).toBe(true);
  });

  it("allows a hundredth and 16 KiB more than the source, and not a byte over", () => {
    const most = 10_000_000 + 100_000 + 16_384;
    expect(fitsAsCopy(most, { sourceBytes: 10_000_000 })).toBe(true);
    expect(fitsAsCopy(most + 1, { sourceBytes: 10_000_000 })).toBe(false);
  });

  it("refuses a copy with 319 kB of empty room in an 8 MB file", () => {
    expect(fitsAsCopy(8_361_654, { sourceBytes: 8_105_831 })).toBe(false);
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

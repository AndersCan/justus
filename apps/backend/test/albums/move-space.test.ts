import { describe, expect, it } from "vite-plus/test";
import { freeBytesIn } from "../../src/albums/move-space.ts";

describe("freeBytesIn", () => {
  it("multiplies numeric bavail by bsize", () => {
    const fs = { statfsSync: () => ({ bavail: 3, bsize: 4096 }) };
    expect(freeBytesIn(fs, "/data")).toBe(3 * 4096);
  });

  it("accepts bigint fields", () => {
    const fs = { statfsSync: () => ({ bavail: 10n, bsize: 4096n }) };
    expect(freeBytesIn(fs, "/data")).toBe(40960);
  });

  it("returns undefined when statfs throws", () => {
    const fs = {
      statfsSync: () => {
        throw new Error("no statfs");
      },
    };
    expect(freeBytesIn(fs, "/data")).toBeUndefined();
  });
});

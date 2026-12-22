import { describe, expect, it } from "vite-plus/test";
import { createFrameCap } from "./frame-cap";

function countKept(maxFps: number, timestamps: number[]): number {
  const cap = createFrameCap(maxFps);
  return timestamps.filter((timestamp) => cap(timestamp)).length;
}

const evenly = (fps: number, count: number, offset = 0) =>
  Array.from({ length: count }, (_, index) => offset + index / fps);

describe("createFrameCap", () => {
  it("keeps every other frame when 60 fps is capped to 30", () => {
    expect(countKept(30, evenly(60, 60))).toBe(30);
  });

  it("keeps about 30 frames a second from 50 fps", () => {
    const kept = countKept(30, evenly(50, 50));
    expect(kept).toBeGreaterThanOrEqual(29);
    expect(kept).toBeLessThanOrEqual(31);
  });

  it("keeps about 30 frames a second from 240 fps", () => {
    const kept = countKept(30, evenly(240, 240));
    expect(kept).toBeGreaterThanOrEqual(29);
    expect(kept).toBeLessThanOrEqual(31);
  });

  it("drops nothing at 30 fps with +-8 ms jitter", () => {
    const timestamps = evenly(30, 60).map(
      (time, index) => time + (index % 2 === 0 ? 0.008 : -0.008),
    );
    expect(countKept(30, timestamps)).toBe(60);
  });

  it("keeps the normal rate after a long gap", () => {
    const before = evenly(30, 30);
    const after = evenly(30, 30, 60);
    const cap = createFrameCap(30);
    expect(before.every((timestamp) => cap(timestamp))).toBe(true);
    expect(after.every((timestamp) => cap(timestamp))).toBe(true);
  });

  it("rejects a non-positive or infinite rate", () => {
    expect(() => createFrameCap(0)).toThrow(RangeError);
    expect(() => createFrameCap(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });
});

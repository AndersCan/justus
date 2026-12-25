import type { PickedVideo } from "@justus/core";
import { expect, it } from "vite-plus/test";
import { highTooLargeOf, withoutLargeHigh } from "./video-plan";

it("offers High up to the size that counts as large", () => {
  const sizes = { original: 900_000_000, default: 125_000_000, high: 250_000_000 };
  expect(withoutLargeHigh(sizes)).toEqual(sizes);
});

it("keeps only the size of a High copy that would be large", () => {
  const sizes = { original: 900_000_000, default: 125_000_001 };
  expect(withoutLargeHigh({ ...sizes, high: 250_000_001 })).toEqual({
    ...sizes,
    highTooLarge: 250_000_001,
  });
});

it("has nothing to say about High where it was no option anyway", () => {
  const sizes = { original: 900_000_000, default: 300_000_000 };
  expect(withoutLargeHigh(sizes)).toEqual(sizes);
});

const filmed: PickedVideo = {
  id: "play",
  name: "play.mov",
  sha256: "ab".repeat(32),
  bytes: 2_000_000 * 60 * 6,
  durationMs: 6 * 60_000,
  width: 1920,
  height: 1080,
  rotation: 0,
  codec: "hvc1",
  fps: 30,
  bitrate: 16_000_000,
  hdr: false,
  audioCodec: "mp4a",
  audioChannels: 2,
  hasTrimEdit: false,
  canEncode: { short720: true, short1080: true },
};

it("knows from the pick on whether High would be large: six minutes fit, seven do not", () => {
  expect(highTooLargeOf(filmed)).toBeUndefined();
  const longer = { ...filmed, durationMs: 7 * 60_000, bytes: 2_000_000 * 60 * 7 };
  expect(highTooLargeOf(longer)).toBe(267_540_000);
});

it("rules High out by its size also for a video that is too long for any copy", () => {
  const wholeDay = { ...filmed, durationMs: 4 * 60 * 60_000, bytes: 28_000_000_000 };
  expect(highTooLargeOf(wholeDay)).toBe(9_172_800_000);
});

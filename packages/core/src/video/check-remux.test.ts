import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { checkRemux } from "./check-remux";
import type { RemuxDecision } from "./check-remux";
import type { VideoFile } from "./mp4/read-exactly";
import { VIDEO_PROFILES } from "./profiles";

const FIXTURE_DIR = join(dirname(fileURLToPath(import.meta.url)), "../../fixtures/video");
const profile = VIDEO_PROFILES.default;

/** A fixture file read by byte range, the way a browser File would be. */
function fileFrom(name: string): VideoFile {
  const bytes = readFileSync(join(FIXTURE_DIR, name));
  return {
    size: bytes.length,
    read: (offset, length) => Promise.resolve(bytes.subarray(offset, offset + length)),
  };
}

function remuxed(
  width: number,
  height: number,
  durationMs: number,
  rotation: 0 | 90 | 180 | 270,
  audio: "aac" | "none",
  layout: "moov-first" | "moov-last",
): RemuxDecision {
  return {
    action: "remux",
    facts: { codec: "h264", width, height, durationMs, rotation, audio, layout },
  };
}

function encoded(reason: string): RemuxDecision {
  return { action: "encode", reason: reason as "truncated" };
}

const REMUX_CASES: [string, RemuxDecision][] = [
  ["clean.mp4", remuxed(160, 90, 2500, 0, "aac", "moov-first")],
  ["moov-last.mp4", remuxed(160, 90, 2500, 0, "aac", "moov-last")],
  ["silent.mp4", remuxed(160, 90, 2500, 0, "none", "moov-first")],
  ["rotated-90.mp4", remuxed(90, 160, 2500, 90, "aac", "moov-first")],
  ["udta-location.mp4", remuxed(160, 90, 2500, 0, "aac", "moov-first")],
  ["gps-track.mp4", remuxed(160, 90, 2500, 0, "aac", "moov-first")],
  ["quicktime.mov", remuxed(160, 90, 2500, 0, "aac", "moov-last")],
  ["mono.mp4", remuxed(160, 90, 2500, 0, "aac", "moov-first")],
  ["main-profile.mp4", remuxed(160, 90, 2500, 0, "aac", "moov-first")],
  ["constrained-baseline.mp4", remuxed(160, 90, 2500, 0, "aac", "moov-first")],
];

const ENCODE_CASES: [string, string][] = [
  ["ten-bit.mp4", "bit-depth"],
  ["hevc.mp4", "video-codec"],
  ["hdr-tagged.mp4", "hdr"],
  ["trimmed.mp4", "trimmed"],
  ["fragmented.mp4", "fragmented"],
  ["sixty-fps.mp4", "frame-rate"],
  ["too-tall.mp4", "picture-size"],
  ["long-gap.mp4", "keyframe-gap"],
  ["not-square.mp4", "pixel-shape"],
  ["truncated.mp4", "truncated"],
];

describe("checkRemux on fixture clips", () => {
  for (const [name, expected] of REMUX_CASES) {
    it(`remuxes ${name}`, async () => {
      expect(await checkRemux(fileFrom(name), { profile })).toEqual(expected);
    });
  }
  for (const [name, reason] of ENCODE_CASES) {
    it(`encodes ${name} as ${reason}`, async () => {
      expect(await checkRemux(fileFrom(name), { profile })).toEqual(encoded(reason));
    });
  }
});

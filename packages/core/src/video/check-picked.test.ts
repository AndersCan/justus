import { describe, expect, test } from "vite-plus/test";
import type { PickedVideo } from "../media/video-encoder";
import { looksCopyable } from "./check-picked";
import { VIDEO_PROFILES } from "./profiles";

const fitting: PickedVideo = {
  id: "a",
  name: "a.mp4",
  bytes: 15_000_000,
  sha256: "a",
  durationMs: 60_000,
  width: 720,
  height: 1280,
  rotation: 90,
  codec: "h264",
  fps: 29.97,
  bitrate: 2_000_000,
  hdr: false,
  audioCodec: "aac",
  audioChannels: 2,
  keyframeGapMs: 2000,
  hasTrimEdit: false,
  canEncode: { short720: true, short1080: true },
};
const { default: profile, high } = VIDEO_PROFILES;

describe("whether a phone should copy a picked video", () => {
  test("one that fits, with sound or without", () => {
    const silent = { ...fitting, audioCodec: undefined, audioChannels: undefined };
    expect([looksCopyable(fitting, { profile }), looksCopyable(silent, { profile })]).toEqual([
      true,
      true,
    ]);
  });

  const cases: [string, Partial<PickedVideo>][] = [
    ["another codec", { codec: "hevc" }],
    ["HDR", { hdr: true }],
    ["hidden footage", { hasTrimEdit: true }],
    ["other sound", { audioCodec: "opus" }],
    ["surround sound", { audioChannels: 6 }],
    ["an unknown number of channels", { audioChannels: undefined }],
    ["a larger picture", { width: 1080, height: 1920 }],
    ["an odd side", { width: 719 }],
    ["60 frames a second", { fps: 60 }],
    ["an unknown frame rate", { fps: 0 }],
    ["keyframes far apart", { keyframeGapMs: 8000 }],
    ["an unknown keyframe gap", { keyframeGapMs: undefined }],
    ["more bytes than the rate allows", { bytes: 60_000_000 }],
    ["no length", { durationMs: 0 }],
  ];
  test.each(cases)("not with %s", (_name, changes) => {
    expect(looksCopyable({ ...fitting, ...changes }, { profile })).toBe(false);
  });

  test("a clip of fifty minutes", () => {
    const clip = { ...fitting, durationMs: 50 * 60_000, bytes: 900_000_000 };
    expect(looksCopyable(clip, { profile })).toBe(true);
  });

  test("a full HD video fits High only", () => {
    expect(looksCopyable({ ...fitting, width: 1080, height: 1920 }, { profile: high })).toBe(true);
  });
});

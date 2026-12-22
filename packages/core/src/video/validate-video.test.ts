import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { VIDEO_LIMITS, VIDEO_PROFILES } from "./profiles";
import type { VideoFile } from "./mp4/read-exactly";
import { validateVideo } from "./validate-video";

const FIXTURES = fileURLToPath(new URL("../../fixtures/video/", import.meta.url));
const PROFILE = Object.values(VIDEO_PROFILES)[0];
const OPTIONS = { profile: PROFILE };

/** A file served from bytes, counting every read. */
function fileFrom(bytes: Uint8Array): VideoFile & { reads: number } {
  const file = {
    size: bytes.length,
    reads: 0,
    read: (...range: [offset: number, length: number]) => {
      const [offset, length] = range;
      file.reads += 1;
      return Promise.resolve(bytes.subarray(offset, offset + length));
    },
  };
  return file;
}

/** Bytes of a fixture file. */
function fixture(name: string): Uint8Array {
  return new Uint8Array(readFileSync(`${FIXTURES}${name}`));
}

/** Payload and type of one top-level box. */
interface BoxOptions {
  payload: number[];
}

/** One top-level box: 32-bit size, 4-character type, payload. */
function box(type: string, options: BoxOptions): Uint8Array {
  const size = 8 + options.payload.length;
  const bytes = new Uint8Array(size);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, size);
  for (let index = 0; index < 4; index += 1) {
    bytes[4 + index] = type.charCodeAt(index);
  }
  bytes.set(options.payload, 8);
  return bytes;
}

/** The clean fixture with extra bytes appended. */
function withAppended(extra: Uint8Array): Uint8Array {
  const base = fixture("clean.mp4");
  const bytes = new Uint8Array(base.length + extra.length);
  bytes.set(base, 0);
  bytes.set(extra, base.length);
  return bytes;
}

const ZEROS = new Array<number>(8).fill(0);
const NON_ZERO = [1, 2, 3, 4, 5, 6, 7, 8];

describe("validateVideo on fixtures", () => {
  it.each([
    [
      "clean.mp4",
      {
        codec: "h264",
        width: 160,
        height: 90,
        durationMs: 2500,
        rotation: 0,
        audio: "aac",
        layout: "moov-first",
      },
    ],
    [
      "moov-last.mp4",
      {
        codec: "h264",
        width: 160,
        height: 90,
        durationMs: 2500,
        rotation: 0,
        audio: "aac",
        layout: "moov-last",
      },
    ],
    [
      "silent.mp4",
      {
        codec: "h264",
        width: 160,
        height: 90,
        durationMs: 2500,
        rotation: 0,
        audio: "none",
        layout: "moov-first",
      },
    ],
    [
      "constrained-baseline.mp4",
      {
        codec: "h264",
        width: 160,
        height: 90,
        durationMs: 2500,
        rotation: 0,
        audio: "aac",
        layout: "moov-first",
      },
    ],
    [
      "rotated-90.mp4",
      {
        codec: "h264",
        width: 90,
        height: 160,
        durationMs: 2500,
        rotation: 90,
        audio: "aac",
        layout: "moov-first",
      },
    ],
    [
      "rotated-180.mp4",
      {
        codec: "h264",
        width: 160,
        height: 90,
        durationMs: 2500,
        rotation: 180,
        audio: "aac",
        layout: "moov-first",
      },
    ],
    [
      "rotated-270.mp4",
      {
        codec: "h264",
        width: 90,
        height: 160,
        durationMs: 2500,
        rotation: 270,
        audio: "aac",
        layout: "moov-first",
      },
    ],
  ])("accepts %s with exact facts", async (name, facts) => {
    const result = await validateVideo(fileFrom(fixture(name)), OPTIONS);
    expect(result).toEqual({ ok: true, facts });
  });

  it.each([
    ["gps-track.mp4", "extra-track"],
    ["udta-location.mp4", "metadata"],
    ["quicktime.mov", "not-mp4"],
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
  ])("rejects %s as %s", async (name, reason) => {
    const result = await validateVideo(fileFrom(fixture(name)), OPTIONS);
    expect(result).toEqual({ ok: false, reason });
  });
});

describe("validateVideo on clean.mp4 with appended boxes", () => {
  it("accepts a zero free box", async () => {
    const bytes = withAppended(box("free", { payload: ZEROS }));
    const result = await validateVideo(fileFrom(bytes), OPTIONS);
    expect(result.ok).toBe(true);
  });

  it("rejects a non-zero free box as hidden-data", async () => {
    const bytes = withAppended(box("free", { payload: NON_ZERO }));
    const result = await validateVideo(fileFrom(bytes), OPTIONS);
    expect(result).toEqual({ ok: false, reason: "hidden-data" });
  });

  it("rejects a second mdat with non-zero bytes as hidden-data", async () => {
    const bytes = withAppended(box("mdat", { payload: new Array<number>(20).fill(7) }));
    const result = await validateVideo(fileFrom(bytes), OPTIONS);
    expect(result).toEqual({ ok: false, reason: "hidden-data" });
  });

  it("rejects a uuid box as metadata", async () => {
    const bytes = withAppended(box("uuid", { payload: NON_ZERO }));
    const result = await validateVideo(fileFrom(bytes), OPTIONS);
    expect(result).toEqual({ ok: false, reason: "metadata" });
  });

  it("rejects an unknown box as unexpected-box", async () => {
    const bytes = withAppended(box("zzzz", { payload: NON_ZERO }));
    const result = await validateVideo(fileFrom(bytes), OPTIONS);
    expect(result).toEqual({ ok: false, reason: "unexpected-box" });
  });
});

describe("validateVideo size and read faults", () => {
  it("rejects a file over the limit before any read", async () => {
    const file = fileFrom(fixture("clean.mp4"));
    const big = { ...file, size: VIDEO_LIMITS.bytes + 1 };
    const result = await validateVideo(big, OPTIONS);
    expect(result).toEqual({ ok: false, reason: "too-big" });
    expect(file.reads).toBe(0);
  });

  it.each([[0], [Number.NaN], [-1]])("rejects size %s as truncated", async (size) => {
    const file = fileFrom(fixture("clean.mp4"));
    const result = await validateVideo({ ...file, size }, OPTIONS);
    expect(result).toEqual({ ok: false, reason: "truncated" });
    expect(file.reads).toBe(0);
  });

  it("rejects a read that rejects as unreadable", async () => {
    const size = fixture("clean.mp4").length;
    const file: VideoFile = {
      size,
      read: () => Promise.reject(new Error("disk gone")),
    };
    const result = await validateVideo(file, OPTIONS);
    expect(result).toEqual({ ok: false, reason: "unreadable" });
  });
});

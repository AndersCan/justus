import { describe, expect, it } from "vite-plus/test";
import { canPlayRecord, parseVideoRecord, VIDEO_CODEC, type VideoRecord } from "./video-record";

const good: VideoRecord = {
  codec: "h264",
  durationMs: 1000,
  width: 640,
  height: 480,
  quality: "default",
};

function withOverrides(overrides: object): ReturnType<typeof parseVideoRecord> {
  return parseVideoRecord({ ...good, ...overrides });
}

describe("parseVideoRecord", () => {
  it("keeps only the known keys", () => {
    expect(parseVideoRecord({ ...good, extra: 1, title: "x" })).toStrictEqual(good);
  });

  it("reads a record without a prototype, as the message channel delivers it", () => {
    const delivered: unknown = Object.assign(Object.create(null), good);
    expect(parseVideoRecord(delivered)).toStrictEqual(good);
  });

  it("keeps a known quality and reads any other as default", () => {
    expect(withOverrides({ quality: "high" })).toStrictEqual({ ...good, quality: "high" });
    for (const quality of ["ultra", "toString", "", 7, undefined]) {
      expect(withOverrides({ quality })).toStrictEqual(good);
    }
  });

  it("keeps an unknown well-formed codec", () => {
    expect(withOverrides({ codec: "av1.main-10_x" })).toStrictEqual({
      ...good,
      codec: "av1.main-10_x",
    });
  });

  it("bounds the codec length and characters", () => {
    expect(withOverrides({ codec: "" })).toBeUndefined();
    expect(withOverrides({ codec: "a".repeat(17) })).toBeUndefined();
    expect(withOverrides({ codec: "a".repeat(16) })).toStrictEqual({
      ...good,
      codec: "a".repeat(16),
    });
    expect(withOverrides({ codec: "H264" })).toBeUndefined();
    expect(withOverrides({ codec: "h 264" })).toBeUndefined();
    expect(withOverrides({ codec: 264 })).toBeUndefined();
  });

  it("bounds each number on both sides", () => {
    expect(withOverrides({ durationMs: 1 })).toBeDefined();
    expect(withOverrides({ durationMs: 86_400_000 })).toBeDefined();
    expect(withOverrides({ durationMs: 0 })).toBeUndefined();
    expect(withOverrides({ durationMs: 86_400_001 })).toBeUndefined();
    expect(withOverrides({ width: 1 })).toBeDefined();
    expect(withOverrides({ width: 16_384 })).toBeDefined();
    expect(withOverrides({ width: 0 })).toBeUndefined();
    expect(withOverrides({ width: 16_385 })).toBeUndefined();
    expect(withOverrides({ height: 1 })).toBeDefined();
    expect(withOverrides({ height: 16_384 })).toBeDefined();
    expect(withOverrides({ height: 0 })).toBeUndefined();
    expect(withOverrides({ height: 16_385 })).toBeUndefined();
  });

  it("rejects fractions, NaN, infinities, strings, nulls and arrays", () => {
    expect(withOverrides({ width: 640.5 })).toBeUndefined();
    expect(withOverrides({ durationMs: Number.NaN })).toBeUndefined();
    expect(withOverrides({ height: Number.POSITIVE_INFINITY })).toBeUndefined();
    expect(withOverrides({ width: "640" })).toBeUndefined();
    expect(withOverrides({ height: JSON.parse("null") })).toBeUndefined();
    expect(withOverrides({ height: [480] })).toBeUndefined();
    expect(parseVideoRecord(JSON.parse("null"))).toBeUndefined();
    expect(parseVideoRecord(undefined)).toBeUndefined();
    expect(parseVideoRecord("h264")).toBeUndefined();
    expect(parseVideoRecord(7)).toBeUndefined();
    expect(parseVideoRecord([good])).toBeUndefined();
  });

  it("rejects a record missing a required key", () => {
    const withoutWidth = { codec: good.codec, durationMs: good.durationMs, height: good.height };
    expect(parseVideoRecord(withoutWidth)).toBeUndefined();
  });
});

describe("canPlayRecord", () => {
  it("accepts only this build's codec", () => {
    expect(VIDEO_CODEC).toBe("h264");
    expect(canPlayRecord({ ...good, codec: "h264" })).toBe(true);
    expect(canPlayRecord({ ...good, codec: "av1" })).toBe(false);
  });
});

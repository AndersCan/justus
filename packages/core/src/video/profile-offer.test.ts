import { describe, expect, it } from "vite-plus/test";
import { offerProfiles, type SourceClip } from "./profile-offer";
import { findVideoProfile, VIDEO_LIMITS, VIDEO_PROFILES } from "./profiles";

const MINUTE_MS = 60_000;
const SUPPORTED = { highEncoding: "supported" } as const;
const DEFAULT_RATE = VIDEO_PROFILES.default.videoBitrate + VIDEO_PROFILES.default.audioBitrate;
const HIGH_RATE = VIDEO_PROFILES.high.videoBitrate + VIDEO_PROFILES.high.audioBitrate;

interface BytesAtOptions {
  durationMs: number;
}

/** Bytes of a whole file at a rate in bits per second over a length. */
function bytesAt(rate: number, options: BytesAtOptions): number {
  return (rate * options.durationMs) / 8_000;
}

/** A 1080p, one-minute, 6 Mbit/s clip, with overrides. */
function clipAt(overrides: Partial<SourceClip>): SourceClip {
  return {
    width: 1920,
    height: 1080,
    framesPerSecond: 30,
    audio: "present",
    bytes: bytesAt(6_000_000, { durationMs: MINUTE_MS }),
    durationMs: MINUTE_MS,
    ...overrides,
  };
}

function highOf(source: SourceClip): string {
  return offerProfiles(source, SUPPORTED).high;
}

describe("offerProfiles", () => {
  it("offers High for 4K and 1080p sources", () => {
    expect(highOf(clipAt({ width: 3840, height: 2160 }))).toBe("offered");
    expect(offerProfiles(clipAt({}), SUPPORTED)).toEqual({
      estimates: {
        default: bytesAt(DEFAULT_RATE, { durationMs: MINUTE_MS }),
        high: bytesAt(HIGH_RATE, { durationMs: MINUTE_MS }),
      },
      high: "offered",
    });
  });

  it("hides High for a 720p source", () => {
    expect(highOf(clipAt({ width: 1280, height: 720 }))).toBe("hidden");
  });

  it("hides High when the source rate is below High's rate", () => {
    const bytes = bytesAt(4_000_000, { durationMs: MINUTE_MS });
    expect(highOf(clipAt({ bytes }))).toBe("hidden");
  });

  it("hides High at exactly High's rate", () => {
    const durationMs = 8_000;
    const bytes = bytesAt(HIGH_RATE, { durationMs });
    expect(highOf(clipAt({ bytes, durationMs }))).toBe("hidden");
  });

  it("offers High one bit per second above its rate", () => {
    const durationMs = 8_000;
    const bytes = bytesAt(HIGH_RATE + 1, { durationMs });
    expect(highOf(clipAt({ bytes, durationMs }))).toBe("offered");
  });

  it("hides High when the device cannot encode it", () => {
    expect(offerProfiles(clipAt({}), { highEncoding: "unsupported" }).high).toBe("hidden");
  });

  it("hides High for a clip longer than the limit", () => {
    const durationMs = VIDEO_LIMITS.durationMs + 1_000;
    const bytes = bytesAt(6_000_000, { durationMs });
    expect(highOf(clipAt({ bytes, durationMs }))).toBe("hidden");
  });

  it("hides High when its estimate is over the byte limit", () => {
    const durationMs = VIDEO_LIMITS.durationMs;
    const bytes = bytesAt(6_000_000, { durationMs });
    expect(offerProfiles(clipAt({ bytes, durationMs }), SUPPORTED)).toEqual({
      estimates: {
        default: bytesAt(DEFAULT_RATE, { durationMs }),
        high: bytesAt(HIGH_RATE, { durationMs }),
      },
      high: "hidden",
    });
  });

  it("hides High and gives finite estimates for unusable numbers", () => {
    const broken = clipAt({ width: Number.NaN, height: Number.NaN, bytes: 0, durationMs: 0 });
    expect(offerProfiles(broken, SUPPORTED)).toEqual({
      estimates: { default: 0, high: 0 },
      high: "hidden",
    });
  });

  it("hides High for a NaN byte count and keeps estimates at the profile rates", () => {
    expect(offerProfiles(clipAt({ bytes: Number.NaN }), SUPPORTED)).toEqual({
      estimates: {
        default: bytesAt(DEFAULT_RATE, { durationMs: MINUTE_MS }),
        high: bytesAt(HIGH_RATE, { durationMs: MINUTE_MS }),
      },
      high: "hidden",
    });
  });

  it("never estimates above the source size", () => {
    for (const bytes of [1_000, 123_457, 45_000_000, 250_000_000]) {
      for (const durationMs of [1_000, 3_000, MINUTE_MS, VIDEO_LIMITS.durationMs]) {
        const estimates = offerProfiles(clipAt({ bytes, durationMs }), SUPPORTED).estimates;
        expect([estimates.default <= bytes, estimates.high <= bytes]).toEqual([true, true]);
      }
    }
  });

  it("treats portrait like landscape", () => {
    const portrait = clipAt({ width: 1080, height: 1920 });
    expect(offerProfiles(portrait, SUPPORTED)).toEqual(offerProfiles(clipAt({}), SUPPORTED));
  });
});

describe("findVideoProfile", () => {
  it("finds the table's own rows", () => {
    expect([findVideoProfile("default"), findVideoProfile("high")]).toEqual([
      VIDEO_PROFILES.default,
      VIDEO_PROFILES.high,
    ]);
  });

  it("gives undefined for inherited, unknown or non-text names", () => {
    const names = ["toString", "__proto__", "ultra", 42, undefined];
    expect(names.map(findVideoProfile)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });
});

describe("offerProfiles on a source with few bits for its picture", () => {
  it("hides High when it would step down to the default's picture", () => {
    const { high } = VIDEO_PROFILES;
    const source: SourceClip = {
      width: high.longSide * 2,
      height: high.shortSide * 2,
      framesPerSecond: high.framesPerSecond,
      audio: "present",
      bytes: Math.round((high.videoBitrate * 0.57 * 60) / 8),
      durationMs: 60_000,
    };
    expect(offerProfiles(source, { highEncoding: "supported" }).high).toBe("hidden");
  });
});

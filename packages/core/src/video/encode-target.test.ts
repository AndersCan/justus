import { describe, expect, it } from "vite-plus/test";
import { VIDEO_LIMITS, VIDEO_PROFILES, type VideoProfile } from "./profiles";
import {
  checkBeforeWork,
  checkFinishedSize,
  type EncodeTarget,
  estimateBytes,
  judgeEncode,
  maxOutputBytes,
  planEncode,
  type VideoSource,
} from "./encode-target";

interface Size {
  width: number;
  height: number;
}

interface Rates {
  framesPerSecond: number | undefined;
  bitrate: number | undefined;
  audio: "present" | "none";
}

const profile: VideoProfile = VIDEO_PROFILES.default;
const options = { profile };
const madeUpProfile: VideoProfile = {
  shortSide: 480,
  longSide: 854,
  framesPerSecond: 24,
  videoBitrate: profile.videoBitrate / 2,
  audioBitrate: profile.audioBitrate / 2,
  steps: [480, 240],
  minBitsPerPixel: 0.02,
};

const plain: Rates = { framesPerSecond: undefined, bitrate: undefined, audio: "present" };
const fullHdSize: Size = { width: 1920, height: 1080 };
const hdSize: Size = { width: 1280, height: 720 };

function makeSource(size: Size, rates: Rates): VideoSource {
  return { ...size, ...rates };
}

function planFor(size: Size, rates: Rates): EncodeTarget {
  return planEncode(makeSource(size, rates), options);
}

const hdTarget = planFor(hdSize, plain);
const fullHdTarget = planFor(fullHdSize, plain);

describe("planEncode sizes", () => {
  it("fits 1920x1080 to the default row", () => {
    expect(fullHdTarget).toEqual({
      width: 1280,
      height: 720,
      framesPerSecond: profile.framesPerSecond,
      videoBitrate: profile.videoBitrate,
      audioBitrate: profile.audioBitrate,
    });
  });

  it("fits portrait 1080x1920 by the short side", () => {
    expect(planFor({ width: 1080, height: 1920 }, plain)).toMatchObject({
      width: 720,
      height: 1280,
    });
  });

  it("fits 3840x2160 down", () => {
    expect(planFor({ width: 3840, height: 2160 }, plain)).toMatchObject({
      width: 1280,
      height: 720,
    });
  });

  it("rounds odd sides down to even", () => {
    expect(planFor({ width: 641, height: 481 }, plain)).toMatchObject({ width: 640, height: 480 });
  });

  it("fits 2560x1080 by the long side", () => {
    expect(planFor({ width: 2560, height: 1080 }, plain)).toMatchObject({
      width: 1280,
      height: 540,
      videoBitrate: profile.videoBitrate * 0.75,
    });
  });

  it("does not upscale a small source", () => {
    expect(planFor({ width: 320, height: 240 }, plain)).toMatchObject({ width: 320, height: 240 });
  });

  it("plans with a second, made-up profile", () => {
    const target = planEncode(makeSource(fullHdSize, plain), { profile: madeUpProfile });
    expect(target).toMatchObject({ width: 852, height: 480, framesPerSecond: 24 });
  });
});

describe("planEncode frame rate", () => {
  it("keeps 24 fps", () => {
    expect(planFor(fullHdSize, { ...plain, framesPerSecond: 24 }).framesPerSecond).toBe(24);
  });

  it("caps 60 fps at the profile rate", () => {
    expect(planFor(fullHdSize, { ...plain, framesPerSecond: 60 }).framesPerSecond).toBe(
      profile.framesPerSecond,
    );
  });

  it("uses the profile rate when the source rate is unknown", () => {
    expect(planFor(fullHdSize, plain).framesPerSecond).toBe(profile.framesPerSecond);
  });
});

describe("planEncode ladder and rates", () => {
  it("steps to 540 when the source rate is low", () => {
    expect(planFor(fullHdSize, { ...plain, bitrate: 1_300_000 })).toMatchObject({
      width: 960,
      height: 540,
      videoBitrate: 1_204_000,
      audioBitrate: profile.audioBitrate,
    });
  });

  it("steps to 480 when the source rate is lower again", () => {
    expect(planFor(fullHdSize, { ...plain, bitrate: 700_000 })).toMatchObject({
      width: 852,
      height: 480,
      videoBitrate: 604_000,
    });
  });

  it("keeps 360 with a very low rate", () => {
    expect(planFor(fullHdSize, { ...plain, bitrate: 300_000 })).toEqual({
      width: 640,
      height: 360,
      framesPerSecond: profile.framesPerSecond,
      videoBitrate: 225_000,
      audioBitrate: 75_000,
    });
  });

  it("gives all video rate to a silent source", () => {
    expect(planFor(fullHdSize, { ...plain, audio: "none" })).toEqual({
      width: 1280,
      height: 720,
      framesPerSecond: profile.framesPerSecond,
      videoBitrate: profile.videoBitrate,
      audioBitrate: 0,
    });
  });

  it("treats hostile numbers as unknown and stays finite", () => {
    const unknown = planFor(fullHdSize, plain);
    const bad = [Number.NaN, 0, -5, Number.POSITIVE_INFINITY];
    for (const badNumber of bad) {
      expect(
        planFor(fullHdSize, { framesPerSecond: badNumber, bitrate: badNumber, audio: "present" }),
      ).toEqual(unknown);
      expect(planFor({ width: badNumber, height: badNumber }, plain)).toMatchObject({
        width: 1280,
        height: 720,
      });
    }
    expect(unknown.videoBitrate).toBeGreaterThanOrEqual(1);
  });

  it("keeps every target within the source size and rate", () => {
    const sizes: Size[] = [
      { width: 2, height: 2 },
      { width: 3, height: 7 },
      { width: 101, height: 7 },
      { width: 320, height: 240 },
      { width: 641, height: 481 },
      { width: 1280, height: 720 },
      { width: 1080, height: 1920 },
      { width: 2560, height: 1080 },
      { width: 3840, height: 2160 },
    ];
    const rates = [1000, 50_000, 300_000, 1_000_000, 5_000_000, 50_000_000];
    const frames: (number | undefined)[] = [undefined, 15, 24, 30, 60];
    const audios: ("present" | "none")[] = ["present", "none"];
    for (const size of sizes) {
      for (const rate of rates) {
        for (const framesPerSecond of frames) {
          for (const audio of audios) {
            const target = planFor(size, { framesPerSecond, bitrate: rate, audio });
            expect(target.width).toBeLessThanOrEqual(size.width);
            expect(target.height).toBeLessThanOrEqual(size.height);
            expect(target.videoBitrate + target.audioBitrate).toBeLessThanOrEqual(rate);
            expect(target.framesPerSecond).toBeLessThanOrEqual(profile.framesPerSecond);
          }
        }
      }
    }
  });
});

describe("sizes and limits", () => {
  it("estimates bytes, rounded up", () => {
    expect(estimateBytes(hdTarget, { durationMs: 1000 })).toBe(324_500);
    expect(estimateBytes(hdTarget, { durationMs: 1 })).toBe(325);
  });

  it("checks duration and estimate before work", () => {
    const huge: EncodeTarget = { ...hdTarget, videoBitrate: profile.videoBitrate * 100 };
    expect(checkBeforeWork(hdTarget, { durationMs: VIDEO_LIMITS.durationMs })).toBeUndefined();
    expect(checkBeforeWork(hdTarget, { durationMs: VIDEO_LIMITS.durationMs + 1 })).toBe("too-long");
    expect(checkBeforeWork(huge, { durationMs: VIDEO_LIMITS.durationMs })).toBe("too-big");
    expect(checkBeforeWork(hdTarget, { durationMs: Number.NaN })).toBeUndefined();
  });

  it("checks the finished size", () => {
    expect(checkFinishedSize(VIDEO_LIMITS.bytes)).toBeUndefined();
    expect(checkFinishedSize(VIDEO_LIMITS.bytes + 1)).toBe("too-big");
    expect(checkFinishedSize(Number.NaN)).toBe("too-big");
    expect(checkFinishedSize(Number.POSITIVE_INFINITY)).toBe("too-big");
  });

  it("allows a tenth over the planned rate and 256 KiB, so a short noisy clip passes", () => {
    const second = maxOutputBytes({ width: 1280, height: 720, durationMs: 1000 }, options);
    const tenSeconds = maxOutputBytes({ width: 1280, height: 720, durationMs: 10_000 }, options);
    const { videoBitrate, audioBitrate } = VIDEO_PROFILES.default;
    const plannedBytes = (videoBitrate + audioBitrate) / 8;
    expect([second, tenSeconds]).toEqual([
      Math.floor(plannedBytes * 1.1 + 262_144),
      Math.floor(plannedBytes * 11 + 262_144),
    ]);
  });

  it("still refuses a copy one byte larger than its source, whatever the allowance", () => {
    const target = planEncode(
      { width: 640, height: 360, framesPerSecond: 30, bitrate: 400_000, audio: "none" },
      { profile: VIDEO_PROFILES.default },
    );
    const finished = {
      target,
      outputBytes: 50_001,
      sourceBytes: 50_000,
      attempt: 4,
    } as const;
    expect(judgeEncode(finished, { profile: VIDEO_PROFILES.default })).toEqual({
      action: "refuse",
      reason: "larger-than-source",
    });
  });

  it("bounds one full-size minute of the default row", () => {
    const bytes = maxOutputBytes({ width: 1280, height: 720, durationMs: 60_000 }, options);
    expect(bytes).toBeLessThanOrEqual(24_000_000);
  });
});

describe("judgeEncode", () => {
  it("keeps a finished encode not larger than the source", () => {
    expect(
      judgeEncode({ target: hdTarget, outputBytes: 100, sourceBytes: 200, attempt: 1 }, options),
    ).toEqual({ action: "keep" });
  });

  it("refuses too-big before anything else", () => {
    expect(
      judgeEncode(
        {
          target: hdTarget,
          outputBytes: VIDEO_LIMITS.bytes + 1,
          sourceBytes: VIDEO_LIMITS.bytes * 2,
          attempt: 1,
        },
        options,
      ),
    ).toEqual({ action: "refuse", reason: "too-big" });
    expect(
      judgeEncode(
        { target: hdTarget, outputBytes: Number.NaN, sourceBytes: 200, attempt: 1 },
        options,
      ),
    ).toEqual({ action: "refuse", reason: "too-big" });
  });

  it("retries one step lower with a strictly cheaper rate", () => {
    const verdict = judgeEncode(
      { target: hdTarget, outputBytes: 300, sourceBytes: 200, attempt: 1 },
      options,
    );
    expect(verdict).toEqual({
      action: "retry",
      target: {
        width: 960,
        height: 540,
        framesPerSecond: profile.framesPerSecond,
        videoBitrate: 1_406_250,
        audioBitrate: profile.audioBitrate,
      },
    });
    expect(verdict.action === "retry" && verdict.target.videoBitrate < hdTarget.videoBitrate).toBe(
      true,
    );
    expect(
      verdict.action === "retry" &&
        estimateBytes(verdict.target, { durationMs: 60_000 }) <
          estimateBytes(hdTarget, { durationMs: 60_000 }),
    ).toBe(true);
  });

  it("refuses the fourth encode that is still larger than the source", () => {
    expect(
      judgeEncode({ target: hdTarget, outputBytes: 300, sourceBytes: 200, attempt: 4 }, options),
    ).toEqual({ action: "refuse", reason: "larger-than-source" });
  });

  it("makes a small clip smaller still below the last step, and lowers its rate by what was too much", () => {
    const smallest = planFor({ width: 640, height: 360 }, plain);
    const verdict = judgeEncode(
      { target: smallest, outputBytes: 300, sourceBytes: 100, attempt: 3 },
      options,
    );
    expect(verdict).toEqual({
      action: "retry",
      target: {
        ...smallest,
        width: 480,
        height: 270,
        videoBitrate: Math.floor((smallest.videoBitrate / 3) * 0.85),
      },
    });
  });
});

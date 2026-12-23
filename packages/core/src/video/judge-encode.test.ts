import { describe, expect, it, test } from "vite-plus/test";
import { type EncodeTarget, planEncode } from "./encode-target";
import { type FinishedEncode, judgeEncode, maxCopyBytes } from "./judge-encode";
import { planClip, type SourceClip } from "./profile-offer";
import { VIDEO_LIMITS, VIDEO_PROFILES, type VideoProfileName } from "./profiles";

const profile = VIDEO_PROFILES.default;
const hdTarget = planEncode(
  { width: 1280, height: 720, framesPerSecond: 30, bitrate: undefined, audio: "present" },
  { profile },
);
const minute = { target: hdTarget, sourceBytes: 200_000_000, durationMs: 60_000, attempt: 1 };

function verdictOn(changes: Partial<FinishedEncode>) {
  return judgeEncode({ ...minute, outputBytes: 1, ...changes }, { profile });
}

describe("judgeEncode", () => {
  it("keeps an encode not larger than the source", () => {
    expect(verdictOn({ outputBytes: 200, sourceBytes: 200 })).toEqual({ action: "keep" });
  });

  it("refuses the fourth encode that is a byte larger than the source", () => {
    const verdict = verdictOn({ outputBytes: 201, sourceBytes: 200, attempt: 4 });
    expect(verdict).toEqual({ action: "refuse", reason: "not-small-enough" });
  });

  it("says too-big when the last try is over the upload limit or has no size", () => {
    const tooBig = { action: "refuse", reason: "too-big" };
    expect(verdictOn({ outputBytes: VIDEO_LIMITS.bytes + 1, attempt: 4 })).toEqual(tooBig);
    expect(verdictOn({ outputBytes: Number.NaN })).toEqual(tooBig);
  });

  it("lowers only the rate, by how far the file was over, while the encoder follows it", () => {
    const limit = maxCopyBytes(minute, { profile });
    const verdict = verdictOn({ outputBytes: limit * 1.25 });
    const videoBitrate = Math.floor((hdTarget.videoBitrate / 1.25) * 0.9);
    const target = { ...hdTarget, videoBitrate };
    expect(verdict).toEqual({ action: "retry", plan: "same", target });
  });
});

/** Video bits a second Chrome made of these clips, whatever rate below that it was asked for. */
type Measured = readonly (readonly [shortSide: number, bitsPerSecond: number])[];
const CONFETTI: Measured = [
  [360, 811_000],
  [400, 2_500_000],
  [450, 2_780_000],
  [500, 3_520_000],
  [540, 10_500_000],
  [570, 7_950_000],
  [660, 9_580_000],
  [720, 9_120_000],
  [840, 12_600_000],
  [960, 13_670_000],
  [1080, 18_530_000],
];
/** Grain that a slightly smaller picture smooths away. */
const GRAIN: Measured = [
  [720, 2_300_000],
  [840, 5_240_000],
  [1020, 5_380_000],
  [1080, 29_380_000],
];

const clip: SourceClip = {
  width: 1920,
  height: 1080,
  framesPerSecond: 30,
  audio: "present",
  bytes: 45_000_000,
  durationMs: 10_000,
};

function bytesOf(target: EncodeTarget, measured: Measured): number {
  const size = measured.find(([shortSide]) => shortSide >= target.height) ?? measured[0];
  const bits = Math.max(size[1], target.videoBitrate) + target.audioBitrate;
  return (bits * clip.durationMs) / 8000;
}

interface ShrinkMeasuredOptions {
  quality: VideoProfileName;
}

/** Tries as the app does, until the copy is kept or refused. */
function shrinkMeasured(measured: Measured, options: ShrinkMeasuredOptions) {
  const fallback = { target: planClip(clip, { profile }), profile };
  let quality = options.quality;
  let target = planClip(clip, { profile: VIDEO_PROFILES[quality] });
  for (let attempt = 1; ; attempt += 1) {
    const outputBytes = bytesOf(target, measured);
    const finished = {
      target,
      outputBytes,
      sourceBytes: clip.bytes,
      durationMs: clip.durationMs,
      attempt,
    };
    const verdict = judgeEncode(finished, {
      profile: VIDEO_PROFILES[quality],
      ...(quality === "high" ? { fallback } : {}),
    });
    if (verdict.action !== "retry") {
      return { action: verdict.action, attempt, quality, target, outputBytes };
    }
    quality = verdict.plan === "fallback" ? "default" : quality;
    target = verdict.target;
  }
}

describe("High over its rate, though within the limit", () => {
  const high = VIDEO_PROFILES.high;
  const highTarget = planClip(clip, { profile: high });
  const fallback = { target: planClip(clip, { profile }), profile };
  const finished = { target: highTarget, sourceBytes: clip.bytes, durationMs: 10_000, attempt: 1 };
  /** Grain at 1080: a third over, and worse to look at than the default. */
  const grain = { ...finished, outputBytes: 8_472_718 };

  it("takes the default's picture at its own rate where the encoder keeps strictly to a rate", () => {
    const verdict = judgeEncode(grain, { profile: high, fallback, rateControl: "strict" });
    const target = { ...highTarget, width: 1280, height: 720 };
    expect(verdict).toEqual({ action: "retry", plan: "same", target });
  });

  it("is kept where the encoder may just be loose, and when it is within its rate", () => {
    const keep = { action: "keep" };
    expect(judgeEncode(grain, { profile: high, fallback })).toEqual(keep);
    const ordinary = { ...finished, outputBytes: 6_300_000 };
    expect(judgeEncode(ordinary, { profile: high, fallback, rateControl: "strict" })).toEqual(keep);
  });
});

describe("clips Chrome made too large", () => {
  test("confetti: the second try fits, with a picture not much smaller than needed", () => {
    const { action, attempt, target } = shrinkMeasured(CONFETTI, { quality: "default" });
    expect([action, attempt]).toEqual(["keep", 2]);
    expect(target.height).toBeGreaterThan(430);
    expect(target.videoBitrate).toBe(profile.videoBitrate);
  });

  test("confetti in High: ends as the default does, and is called that", () => {
    const { attempt, ...high } = shrinkMeasured(CONFETTI, { quality: "high" });
    const { attempt: defaultAttempt, ...expected } = shrinkMeasured(CONFETTI, {
      quality: "default",
    });
    expect(high).toEqual(expected);
    expect([attempt, defaultAttempt]).toEqual([3, 2]);
  });

  test("grain in High: keeps the default's picture and more rate than the default has", () => {
    const { action, attempt, quality, target } = shrinkMeasured(GRAIN, { quality: "high" });
    expect([action, attempt, quality]).toEqual(["keep", 2, "high"]);
    expect([target.height, target.videoBitrate]).toEqual([720, 5_000_000]);
  });
});

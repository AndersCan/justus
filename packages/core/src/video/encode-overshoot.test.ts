import { describe, expect, it, test } from "vite-plus/test";
import { type EncodeTarget, estimateBytes, maxOutputBytes, planEncode } from "./encode-target";
import { judgeEncode } from "./judge-encode";
import { VIDEO_LIMITS, VIDEO_PROFILES, type VideoProfile } from "./profiles";

interface Encoder {
  /** How much larger its files are than asked: 0.2 is a fifth too large. */
  overshoot: number;
  /** Bits per pixel per frame it cannot go below on this scene, whatever the rate it is given. */
  coarsest?: number;
}

interface Scene extends Encoder {
  profile: VideoProfile;
  durationMs: number;
}

const FULL_HD = { width: 1920, height: 1080, framesPerSecond: 30, audio: "present" } as const;
const SOURCE_RATE = 25_000_000;
/** A finished file may end this much before its source. */
const LOST_END_MS = 150;

function encodedBytes(target: EncodeTarget, scene: Scene): number {
  const asked = estimateBytes(target, { durationMs: scene.durationMs }) * (1 + scene.overshoot);
  const pixels = target.width * target.height * target.framesPerSecond * (scene.durationMs / 1000);
  return Math.ceil(Math.max(asked, ((scene.coarsest ?? 0) * pixels) / 8));
}

/** Shrinks as the app does, until the copy is kept or refused. */
function shrinkScene(scene: Scene) {
  const { profile, durationMs } = scene;
  const sourceBytes = (SOURCE_RATE * durationMs) / 8000;
  let target = planEncode({ ...FULL_HD, bitrate: SOURCE_RATE }, { profile });
  for (let attempt = 1; ; attempt += 1) {
    const outputBytes = encodedBytes(target, scene);
    const verdict = judgeEncode(
      { target, outputBytes, sourceBytes, durationMs, attempt },
      { profile },
    );
    if (verdict.action !== "retry") {
      return { action: verdict.action, attempt, outputBytes, target };
    }
    target = verdict.target;
  }
}

function backendTakes(outputBytes: number, scene: Scene): boolean {
  const durationMs = scene.durationMs - LOST_END_MS;
  return outputBytes <= maxOutputBytes({ durationMs, profile: scene.profile });
}

const OVERSHOOTS = [0.05, 0.1, 0.2, 0.3, 0.45, 0.6];
/** The longest video for which High is offered, since its estimate is just within the upload limit. */
const LONGEST_HIGH_MS = 392_000;
const CLIPS = [
  { name: "default", profile: VIDEO_PROFILES.default, lengths: [2000, 8000, 60_000, 600_000] },
  { name: "high", profile: VIDEO_PROFILES.high, lengths: [2000, 8000, 60_000, LONGEST_HIGH_MS] },
];
const SCENES = CLIPS.flatMap(({ name, profile, lengths }) =>
  lengths.flatMap((durationMs) =>
    OVERSHOOTS.map((overshoot) => ({ name, profile, durationMs, overshoot })),
  ),
);

describe("an encoder that makes files larger than asked", () => {
  test.each(SCENES)(
    "$name, $durationMs ms, $overshoot too large: kept within two tries, and the backend takes it",
    (scene) => {
      const { action, attempt, outputBytes, target } = shrinkScene(scene);
      expect(action).toBe("keep");
      expect(backendTakes(outputBytes, scene)).toBe(true);
      expect(attempt).toBeLessThanOrEqual(2);
      // Only the rate comes down: the picture stays as sharp as planned.
      expect(target.height).toBe(scene.profile.shortSide);
    },
  );

  test.each(SCENES.filter(({ durationMs }) => durationMs <= 8000))(
    "$name, $durationMs ms, $overshoot too large: a short clip is encoded once",
    (scene) => {
      expect(shrinkScene(scene).attempt).toBe(1);
    },
  );

  test.each(CLIPS.flatMap(({ lengths, ...clip }) => lengths.map((ms) => ({ ...clip, ms }))))(
    "$name, $ms ms of a scene it cannot make coarser: a smaller picture fits",
    ({ profile, ms }) => {
      const scene: Scene = { profile, durationMs: ms, overshoot: 0.3, coarsest: 0.3 };
      const { action, outputBytes } = shrinkScene(scene);
      expect(action).toBe("keep");
      expect(backendTakes(outputBytes, scene)).toBe(true);
    },
  );
});

describe("the most a finished file may have", () => {
  it("stays near the planned rate on a long clip and leaves room on a short one", () => {
    const { profile } = CLIPS[0];
    const megabytes = [2000, 8000, 60_000, 600_000].map(
      (durationMs) => Math.round(maxOutputBytes({ durationMs, profile }) / 100_000) / 10,
    );
    expect(megabytes).toEqual([2.3, 4.5, 23, 215.8]);
  });

  it("is never above the upload limit", () => {
    const bytes = maxOutputBytes({
      durationMs: VIDEO_LIMITS.durationMs,
      profile: VIDEO_PROFILES.high,
    });
    expect(bytes).toBe(VIDEO_LIMITS.bytes);
  });
});

import { expect, test } from "@playwright/test";
import { clip } from "./clips.ts";
import { type SavedOutput, shrinkFile } from "./encoder-page.ts";
import {
  errorOf,
  expectDelivery,
  expectNoSecrets,
  expectSameTimes,
  expectUpright,
  outcome,
} from "./delivery.ts";
import { decodedFrames, frameTimes, holdsText, meanLuma, probeFile } from "./probe-file.ts";

const videoOf = (path: string) => {
  const picture = probeFile(path).streams.find((stream) => stream.codec_type === "video");
  if (!picture) {
    throw new Error(`no picture in ${path}`);
  }
  return picture;
};

test.beforeEach(async ({ page }) => {
  await page.goto("/");
});

for (const degrees of [0, 90, 180, 270] as const) {
  test(`turned-${degrees}`, async ({ page }) => {
    const out = await shrinkFile(page, {
      file: clip(`turned-${degrees}.mp4`),
      name: `turned-${degrees}`,
    });
    expectDelivery(out);
    expectUpright(out, degrees);
    const v = videoOf(out.video);
    expect(v.height > v.width).toBe(degrees % 180 !== 0);
  });
}

test("silent", async ({ page }) => {
  const out = await shrinkFile(page, { file: clip("silent.mp4"), name: "silent" });
  expectDelivery(out);
  expect(probeFile(out.video).streams.filter((s) => s.codec_type === "audio")).toHaveLength(0);
});

test("fps60 is capped to 30", async ({ page }) => {
  const out = await shrinkFile(page, { file: clip("fps60.mp4"), name: "fps60" });
  expectDelivery(out);
  expect(frameTimes(out.video)).toHaveLength(90);
});

test("fps24 is kept", async ({ page }) => {
  const out = await shrinkFile(page, { file: clip("fps24.mp4"), name: "fps24" });
  expectDelivery(out);
  expect(frameTimes(out.video)).toHaveLength(72);
  expectSameTimes(frameTimes(out.video), frameTimes(clip("fps24.mp4")));
});

test("variable frame rate keeps its times", async ({ page }) => {
  const out = await shrinkFile(page, { file: clip("variable.mp4"), name: "variable" });
  expectDelivery(out);
  expectSameTimes(frameTimes(out.video), frameTimes(clip("variable.mp4")));
});

test("odd.webm", async ({ page }) => {
  const out = await shrinkFile(page, { file: clip("odd.webm"), name: "odd" });
  expectDelivery(out);
});

test("long.mp4", async ({ page }) => {
  const out = await shrinkFile(page, { file: clip("long.mp4"), name: "long" });
  expectDelivery(out);
});

test("tagged.mp4 keeps no secrets", async ({ page }) => {
  const out = await shrinkFile(page, { file: clip("tagged.mp4"), name: "tagged" });
  expectDelivery(out);
  expect(out.item.takenAt).toBe("2025-06-01T10:11:12+00:00");
  expectNoSecrets(out, holdsText);
});

test("trimmed.mp4", async ({ page }) => {
  const out = await shrinkFile(page, { file: clip("trimmed.mp4"), name: "trimmed" });
  expectDelivery(out);
  expect(out.item.hasTrimEdit).toBe(true);
  const ms = Number(probeFile(out.video).format.duration) * 1000;
  expect(Math.abs(ms - out.item.durationMs)).toBeLessThanOrEqual(50);
  expect(
    Math.abs(frameTimes(out.video).length - decodedFrames(clip("trimmed.mp4"))),
  ).toBeLessThanOrEqual(1);
});

test("a long picture that the trim cuts in two stays from the start", async ({ page }) => {
  const out = await shrinkFile(page, { file: clip("trimmed-still.mp4"), name: "trimmed-still" });
  expectDelivery(out);
  const [first = NaN, second = NaN] = frameTimes(out.video);
  expect(first).toBeCloseTo(0, 2);
  expect(second).toBeCloseTo(1, 1);
});

test("fade-in poster is not black", async ({ page }) => {
  const out = await shrinkFile(page, { file: clip("fade-in.mp4"), name: "fade-in" });
  expectDelivery(out);
  const luma = meanLuma(out.poster);
  console.log("fade-in poster mean luma", luma);
  expect(luma).toBeGreaterThan(16);
});

for (const name of ["hlg", "pq"]) {
  test(name, async ({ page }) => {
    const out = await outcome(page, { file: clip(`${name}.webm` as never), name });
    console.log(name, errorOf(out));
    if (errorOf(out) === "none") {
      expectDelivery(out as SavedOutput);
      expectUpright(out as SavedOutput);
    } else {
      expect(errorOf(out)).toBe("cannot-convert-hdr");
    }
  });
}

test("a protected video is named as one", async ({ page }) => {
  const out = await outcome(page, { file: clip("protected.mp4"), name: "protected" });
  expect(errorOf(out)).toBe("copy-protected");
});

test("hevc follows the page decoder", async ({ page }) => {
  const decodes = await page.evaluate(
    async () =>
      (await VideoDecoder.isConfigSupported({ codec: "hvc1.1.6.L93.B0" })).supported === true,
  );
  const out = await outcome(page, { file: clip("hevc.mp4"), name: "hevc" });
  console.log("hevc decoder", decodes ? "yes" : "no", "result", errorOf(out));
  if (decodes) {
    expect(errorOf(out)).toBe("none");
    expectDelivery(out as SavedOutput);
  } else {
    expect(errorOf(out)).toBe("unsupported-source");
  }
});

// Mono stays mono; six channels become two.
for (const { name, channels } of [
  { name: "opus", channels: 1 },
  { name: "surround", channels: 2 },
] as const) {
  test(name, async ({ page }) => {
    const aac = await page.evaluate(() => window.encoderPage.canEncodeAac());
    const out = await outcome(page, { file: clip(`${name}.mp4`), name });
    console.log(name, aac ? "aac path" : "no-aac path", errorOf(out));
    if (!aac) {
      expect(errorOf(out)).toBe("sound-would-be-lost");
      return;
    }
    expect(errorOf(out)).toBe("none");
    const ok = out as SavedOutput;
    expectDelivery(ok);
    const audio = probeFile(ok.video).streams.find((s) => s.codec_type === "audio");
    expect(audio?.codec_name).toBe("aac");
    expect(audio?.profile).toBe("LC");
    expect(audio?.channels).toBe(channels);
  });
}

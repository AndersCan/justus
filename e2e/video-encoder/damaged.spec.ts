import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { clip, type ClipName } from "./clips.ts";
import { errorOf, outcome } from "./delivery.ts";
import { packets, probeFile } from "./probe-file.ts";

const DAMAGED = path.resolve(import.meta.dirname, "../../test-results/video-damaged");
const MODES = ["encode", "remux"] as const;

/** A copy of the clip with its bytes changed. */
function damage(name: ClipName, change: (bytes: Buffer) => Uint8Array): string {
  mkdirSync(DAMAGED, { recursive: true });
  const file = path.join(DAMAGED, `${test.info().testId}-${name}`);
  writeFileSync(file, change(readFileSync(clip(name))));
  return file;
}

function cutAt(share: number) {
  return (bytes: Buffer) => bytes.subarray(0, bytes.length * share);
}

/** Zeros where a download or a memory card lost a part. */
function holeAt(share: number) {
  return (bytes: Buffer) => {
    const start = Math.floor(bytes.length * share);
    return bytes.fill(0, start, start + 65_536);
  };
}

/** Zeros inside one picture, so every length in the file still adds up. */
function holeInPicture(bytes: Buffer): Buffer {
  const key = packets(clip("index-first.mp4"), { track: "v" }).filter((packet) => packet.isKey)[2];
  const start = (key?.position ?? Number.NaN) + 6000;
  return bytes.fill(0, start, start + 4096);
}

function holeInSound(bytes: Buffer): Buffer {
  for (const { position, size } of packets(clip("index-first.mp4"), { track: "a" }).slice(
    100,
    200,
  )) {
    bytes.fill(0, position, position + size);
  }
  return bytes;
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
});

for (const mode of MODES) {
  for (const [label, name, change] of [
    ["cut at 50%, index first", "index-first.mp4", cutAt(0.5)],
    ["cut at 95%, index first", "index-first.mp4", cutAt(0.95)],
    ["cut just before the end, index first", "index-first.mp4", cutAt(0.995)],
    ["cut at 50%, index last", "index-last.mp4", cutAt(0.5)],
    ["cut at 95%, index last", "index-last.mp4", cutAt(0.95)],
    ["a hole in the middle", "index-first.mp4", holeAt(0.5)],
    ["a hole inside one picture", "index-first.mp4", holeInPicture],
    ["a hole in the sound", "index-first.mp4", holeInSound],
  ] as const) {
    test(`${mode} refuses ${label}`, async ({ page }) => {
      const file = damage(name, change);
      expect(errorOf(await outcome(page, { file, name: "damaged", args: { mode } }))).toBe(
        "unreadable",
      );
    });
  }

  test(`${mode} keeps sound that ends before the picture`, async ({ page }) => {
    const out = await outcome(page, {
      file: clip("short-sound.mp4"),
      name: `short-sound-${mode}`,
      args: { mode },
    });
    expect(errorOf(out)).toBe("none");
    const { video } = out as { video: string };
    expect(Number(probeFile(video).format.duration)).toBeCloseTo(10, 1);
  });
}

test("a last frame that stays long is no lost end", async ({ page }) => {
  const out = await outcome(page, { file: clip("still-end.mp4"), name: "still-end" });
  expect(errorOf(out)).toBe("none");
});

/** The header counts how long the last frame stays, which no frame says. */
function lengthenHeader(bytes: Buffer): Buffer {
  const at = bytes.indexOf(Buffer.from([0x44, 0x89, 0x88])) + 3;
  bytes.writeDoubleBE(bytes.readDoubleBE(at) + 3000, at);
  return bytes;
}

test("a WebM whose header says more than its frames is kept", async ({ page }) => {
  const file = damage("ten-seconds.webm", lengthenHeader);
  expect(errorOf(await outcome(page, { file, name: "still-end-webm" }))).toBe("none");
});

test("a cut WebM is refused", async ({ page }) => {
  const file = damage("ten-seconds.webm", cutAt(0.5));
  expect(errorOf(await outcome(page, { file, name: "damaged" }))).toBe("unreadable");
});

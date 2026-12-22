import { readFileSync } from "node:fs";
import { expect, test } from "vite-plus/test";
import { VIDEO_PROFILES } from "./profiles";
import { validateVideo } from "./validate-video";

const CHROME = readFileSync(new URL("../../fixtures/video/chrome.mp4", import.meta.url));

test("a video made by Chrome is accepted, with its sound", async () => {
  const read = async (offset: number, length: number) =>
    new Uint8Array(CHROME.subarray(offset, offset + length));
  const file = { size: CHROME.length, read };
  const answer = await validateVideo(file, { profile: VIDEO_PROFILES.default });
  expect(answer).toMatchObject({ ok: true, facts: { width: 360, height: 640 } });
});

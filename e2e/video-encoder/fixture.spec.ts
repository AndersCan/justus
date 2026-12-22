import { copyFileSync, mkdirSync, statSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { clip } from "./clips.ts";
import { expectDelivery, expectUpright } from "./delivery.ts";
import { shrinkFile } from "./encoder-page.ts";

/**
 * A small file from Chrome's encoder, which every other viewer must play. Make it again with
 * `WRITE_FIXTURE=1 pnpm test:video fixture`.
 */
const FIXTURE = path.resolve(import.meta.dirname, "../../packages/core/fixtures/video/chrome.mp4");
const MAX_BYTES = 300_000;

test("the committed Chrome file is what Chrome makes", async ({ page }) => {
  await page.goto("/");
  const output = await shrinkFile(page, {
    file: clip("turned-90.mp4"),
    name: "fixture",
    args: { width: 360, height: 640, videoBitrate: 450_000 },
  });
  if (process.env.WRITE_FIXTURE) {
    mkdirSync(path.dirname(FIXTURE), { recursive: true });
    copyFileSync(output.video, FIXTURE);
  }
  const committed = { ...output, video: FIXTURE, bytes: statSync(FIXTURE).size };
  expectDelivery(committed);
  expectUpright(committed, 90);
  expect(committed.bytes).toBeLessThan(MAX_BYTES);
});

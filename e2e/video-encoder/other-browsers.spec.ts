import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { openAlbum } from "../add-photos.ts";
import { copyText } from "../copy.ts";
import { writeFullHdClip, writeLongClip } from "../video-in-app/long-clip.ts";
import { rowOf, seenApp, tileOf } from "./app/screen.ts";

/**
 * Firefox and WebKit on Linux, against the real backend. Both decode with what this computer has
 * installed. This WebKit is not Safari: Safari decodes with macOS or iOS.
 */
test.use(seenApp);

const POSTER = path.resolve(import.meta.dirname, "../fixtures/video/poster.jpg");
const SCRIPT = path.resolve(import.meta.dirname, "../video-in-app/play-video.js");
const FORMAT = 'video/mp4; codecs="avc1.640029, mp4a.40.2"';
const SLOW = { timeout: 90_000 };

interface PlayFacts {
  width: number;
  height: number;
  colours: number;
  sound: boolean;
  part: string;
  wasBuffered: boolean;
}

interface UploadOptions {
  clip: string;
  name: string;
}

/** Puts a finished video into the open album, from the page itself. */
async function upload(page: Page, options: UploadOptions): Promise<string> {
  await page.route("**/long-clip.mp4", (route) => route.fulfill({ path: options.clip }));
  return page.evaluate(async (poster) => {
    const video = await (await fetch("/long-clip.mp4")).arrayBuffer();
    return window.videoCheck.upload({ video, poster, name: "waves.mp4" });
  }, readFileSync(POSTER).toString("base64"));
}

/** Goes on until the video has played after a jump, and presses play where a person would. */
async function play(page: Page): Promise<PlayFacts> {
  let said = "";
  await expect
    .poll(async () => {
      said = await page.evaluate(() => window.videoCheck.step());
      const [word, x, y] = said.split(" ");
      if (word === "press") {
        await page.mouse.click(Number(x), Number(y));
      }
      return said;
    }, SLOW)
    .toMatch(/^done /);
  return JSON.parse(said.slice("done ".length));
}

test.beforeEach(async ({ page }) => {
  await openAlbum(page);
  await page.evaluate(readFileSync(SCRIPT, "utf8"));
});

test("a video from the backend plays, and goes on after a jump over bytes not fetched yet", async ({
  page,
}) => {
  const canPlay = await page.evaluate(
    (format) => document.createElement("video").canPlayType(format),
    FORMAT,
  );
  expect(canPlay).toBe("probably");
  const clip = writeLongClip(test.info().outputDir);
  // Both browsers use one album.
  const name = `${test.info().project.name}.mp4`;
  expect(await upload(page, { clip, name })).toMatch(/^200 /);
  await tileOf(page, { name }).click();
  const facts = await play(page);
  console.log(JSON.stringify(facts));
  expect(facts).toMatchObject({ width: 1280, height: 720, sound: true, part: "206 1000" });
  expect(facts.colours).toBeGreaterThan(8);
  expect(facts.wasBuffered).toBe(false);
});

test("a picked video is shrunk and plays, or the app says why it cannot", async ({ page }) => {
  await page.locator("input[type=file]").setInputFiles(writeFullHdClip(test.info().outputDir));
  const added = tileOf(page, { name: "full-hd.mp4" });
  const refused = rowOf(page, { name: "full-hd.mp4" }).getByText(
    copyText("video_add.cannot_encode"),
  );
  await expect(added.or(refused)).toBeVisible(SLOW);
  console.log(await rowOf(page, { name: "full-hd.mp4" }).allInnerTexts());
});

declare global {
  interface Window {
    videoCheck: {
      upload(options: { video: ArrayBuffer; poster: string; name: string }): Promise<string>;
      step(): string;
    };
  }
}

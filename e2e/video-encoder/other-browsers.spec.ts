import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { openAlbum } from "../add-photos.ts";
import { copyText } from "../copy.ts";
import { writeFullHdClip, writeLongClip } from "../video-in-app/long-clip.ts";
import { restoreNetwork, slowNetwork } from "../video-in-app/slow-network.ts";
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
  sound: "heard" | "listed only" | "none";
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
  // WebKit often sent an empty body when the page read the routed clip and posted it in one go.
  const clip = await page.evaluateHandle(async () => (await fetch("/long-clip.mp4")).arrayBuffer());
  await page.unroute("**/long-clip.mp4");
  const poster = readFileSync(POSTER).toString("base64");
  return page.evaluate(({ clip: video, ...rest }) => window.videoCheck.upload({ video, ...rest }), {
    clip,
    poster,
    name: options.name,
  });
}

/** Both browsers use one album, so each brings files and names of its own. */
function ownVideo() {
  const { project, outputDir } = test.info();
  return { browser: project.name, folder: outputDir, seed: project.name === "firefox" ? 1 : 2 };
}

async function openAndPlay(page: Page, name: string): Promise<PlayFacts> {
  await tileOf(page, { name }).click();
  return play(page);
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
  const { browser, ...options } = ownVideo();
  const name = `${browser}-long.mp4`;
  expect(await upload(page, { clip: writeLongClip(options), name })).toMatch(/^200 /);
  slowNetwork();
  const facts = await openAndPlay(page, name).finally(restoreNetwork);
  console.log(browser, JSON.stringify(facts));
  expect(facts).toMatchObject({ width: 1280, height: 720, sound: "heard", part: "206 1000" });
  expect(facts.colours).toBeGreaterThan(8);
  expect(facts.wasBuffered).toBe(false);
});

// The page must not hear anything here, or "heard" above proves nothing.
test("a sound track that says nothing is listed, not heard", async ({ page }) => {
  const { browser, ...options } = ownVideo();
  const name = `${browser}-silent.mp4`;
  const clip = writeLongClip({ ...options, isSilent: true });
  expect(await upload(page, { clip, name })).toMatch(/^200 /);
  slowNetwork();
  const facts = await openAndPlay(page, name).finally(restoreNetwork);
  console.log(browser, JSON.stringify(facts));
  expect(facts.sound).toBe("listed only");
});

interface LongPlay {
  isFetched: boolean;
  loads: number;
  at: number;
  isSpinning: boolean;
}

/** Counts the open video's loads from before the press on play. */
async function countLoads(page: Page): Promise<void> {
  await page.locator("video").evaluate((video: HTMLVideoElement) => {
    video.dataset.loads = "0";
    video.addEventListener("loadstart", () => {
      video.dataset.loads = String(Number(video.dataset.loads) + 1);
    });
  });
}

/** Jumps once the whole video is there, and watches for longer than the player waits for data. */
function jumpWhenFetched(page: Page): Promise<LongPlay> {
  return page.locator("video").evaluate(async (video: HTMLVideoElement) => {
    function sleep(ms: number): Promise<void> {
      return new Promise((resolve) => setTimeout(resolve, ms));
    }
    function isWhole(): boolean {
      const { buffered } = video;
      return buffered.length === 1 && buffered.end(0) - buffered.start(0) > 239;
    }
    for (let tries = 0; tries < 240 && !(isWhole() && video.currentTime > 1); tries += 1) {
      await sleep(250);
    }
    const isFetched = isWhole();
    video.currentTime = 175;
    await sleep(25_000);
    const isSpinning = document.querySelector("[data-spinner]") !== null;
    return { isFetched, loads: Number(video.dataset.loads), at: video.currentTime, isSpinning };
  });
}

// WebKit on Linux does not say that it plays again after such a jump.
test("a video that is there whole plays on after a jump, and is not loaded again", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "webkit", "Firefox fetches a long video only in parts");
  const { browser, ...options } = ownVideo();
  const name = `${browser}-whole.mp4`;
  const clip = writeLongClip({ ...options, seed: 3 });
  expect(await upload(page, { clip, name })).toMatch(/^200 /);
  await tileOf(page, { name }).click();
  await countLoads(page);
  await page.getByRole("button", { name: /^Play / }).click();
  const seen = await jumpWhenFetched(page);
  console.log(browser, JSON.stringify(seen));
  expect(seen).toMatchObject({ isFetched: true, loads: 1, isSpinning: false });
  expect(seen.at).toBeGreaterThan(190);
});

/** Hands a video to the app as the browser's file picker does, and answers its name. */
async function pick(page: Page): Promise<string> {
  const { browser, ...options } = ownVideo();
  const name = `${browser}-picked.mp4`;
  const file = { name, mimeType: "video/mp4", buffer: readFileSync(writeFullHdClip(options)) };
  await page.locator("input[type=file]").setInputFiles(file);
  return name;
}

test("a picked video is refused where the browser has no file storage", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "webkit", "Firefox has file storage");
  expect(await page.evaluate(() => "getDirectory" in (navigator.storage ?? {}))).toBe(false);
  await expect(page.locator("input[type=file]")).toHaveAttribute("accept", "image/*");
  const name = await pick(page);
  await expect(page.getByText(copyText("video_add.not_on_this_computer"))).toBeVisible();
  await expect(rowOf(page, { name })).toHaveCount(0);
});

test("a picked video is shrunk by the browser itself, and plays", async ({ page, browserName }) => {
  test.skip(browserName === "webkit", "WebKit on Linux has no file storage to shrink a video in");
  const name = await pick(page);
  await expect(rowOf(page, { name })).toContainText(copyText("video_add.added"), SLOW);
  await tileOf(page, { name }).click();
  await page.getByRole("button", { name: /^Play / }).click();
  const video = page.locator("video");
  // Three seconds are fetched whole at once, so there is no jump here.
  await expect
    .poll(() => page.evaluate(() => window.videoCheck.look()), { ...SLOW, intervals: [200] })
    .toBe("moving picture");
  await expect(video).toHaveJSProperty("videoWidth", 1280);
});

declare global {
  interface Window {
    videoCheck: {
      upload(options: { video: ArrayBuffer; poster: string; name: string }): Promise<string>;
      look(): string;
      step(): string;
    };
  }
}

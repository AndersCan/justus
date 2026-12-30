import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { pickViewerItem } from "../album-pages.ts";
import { openAlbum } from "../add-photos.ts";
import { copyText } from "../copy.ts";
import { type NamedVideo, rowOf, seenApp, tileOf } from "./app/screen.ts";
import { clip } from "./clips.ts";
import { probeFile } from "./probe-file.ts";

/** The whole way of a video: the app's own screen, the real encoder and the real backend. Nothing is made up. */
test.use(seenApp);

/** While a copy is made; the sizes depend on the clip. */
const SHRINKING = /Making an? .*copy.*, about /;
const ENCODING = { timeout: 120_000 };
const STARTING = { timeout: 30_000 };
const PLAY_VIDEO = readFileSync(
  path.resolve(import.meta.dirname, "../video-in-app/play-video.js"),
  "utf8",
);
const CLOSED = copyText("video_add.closed_while_adding");

interface PickedClip extends NamedVideo {
  from: Parameters<typeof clip>[0];
}

/** Picks clips under names of their own. An empty box at the end makes each a file the album does not hold yet. */
async function pick(page: Page, clips: PickedClip[]): Promise<void> {
  const files = clips.map(({ name, from }) => {
    const label = Buffer.from(name);
    const box = Buffer.alloc(8);
    box.writeUInt32BE(box.length + label.length);
    box.write("free", 4);
    const path = test.info().outputPath(name);
    writeFileSync(path, Buffer.concat([readFileSync(clip(from)), box, label]));
    return path;
  });
  await page.locator("input[type=file]").setInputFiles(files);
}

test.beforeEach(async ({ page }) => {
  await openAlbum(page);
});

const pressPlay = (page: Page) => page.getByRole("button", { name: /^Play / }).click();

/** For a short video, which is fetched whole before a jump could need more of it. */
async function playStart(page: Page): Promise<void> {
  await pressPlay(page);
  await expect
    .poll(() => page.locator("video").evaluate((it: HTMLVideoElement) => it.currentTime), STARTING)
    .toBeGreaterThan(1);
}

/** Plays, jumps to a part not fetched yet and plays on, checked by the script that the apps are tested with. */
async function playThroughJump(page: Page): Promise<void> {
  const step = () => page.evaluate<string>("videoCheck.step()");
  await page.evaluate(PLAY_VIDEO);
  await expect.poll(step).toMatch(/^press /);
  await pressPlay(page);
  let answer = "";
  await expect
    .poll(async () => (answer = await step()), { ...STARTING, intervals: [100] })
    .toMatch(/^done /);
  const seen = JSON.parse(answer.slice("done ".length));
  expect(seen).toMatchObject({ width: 1920, height: 1080, sound: "heard", part: "206 1000" });
}

/** Plays the video from the album with `play`, then reads the file it played. */
async function playSaved(page: Page, options: NamedVideo, play: (page: Page) => Promise<void>) {
  await tileOf(page, options).click();
  await pickViewerItem(page, { id: "lightbox.details" });
  const details = page.getByRole("dialog", { name: copyText("lightbox.details") });
  const shown = await details.getByText(/^Size: \d+(\.\d+)? MB/).textContent();
  await details.getByRole("button", { name: copyText("photo_holders.close") }).click();
  await expect(details).toHaveCount(0);
  await play(page);
  const video = page.locator("video");
  const address = await video.evaluate((it: HTMLVideoElement) => it.currentSrc);
  const file = await (await page.request.get(address)).body();
  const path = test.info().outputPath(`saved-${options.name}`);
  writeFileSync(path, file);
  await page
    .getByRole("button", { name: copyText("add_friend_sheet.close"), exact: true })
    .first()
    .click();
  await expect(video).toHaveCount(0);
  return {
    shownMegabytes: Number(shown?.match(/([\d.]+) MB/)?.[1]),
    bytes: file.length,
    probe: probeFile(path),
  };
}

test("one video at the default quality and one at High are saved and play", async ({ page }) => {
  await pick(page, [
    { name: "beach.mp4", from: "full-hd.mp4" },
    { name: "lake.mp4", from: "long.mp4" },
  ]);
  const high = rowOf(page, { name: "lake.mp4" }).getByRole("switch");
  await high.click(ENCODING);
  await expect(high).toHaveAttribute("aria-checked", "true");
  for (const name of ["beach.mp4", "lake.mp4"]) {
    await expect(rowOf(page, { name })).toContainText(copyText("video_add.added"), ENCODING);
  }
  for (const [name, height, play] of [
    ["beach.mp4", 720, playStart],
    ["lake.mp4", 1080, playThroughJump],
  ] as const) {
    const { shownMegabytes, bytes, probe } = await playSaved(page, { name }, play);
    expect(Math.abs(shownMegabytes - bytes / 1_000_000)).toBeLessThan(0.51);
    expect(probe.streams.map((stream) => stream.codec_name)).toEqual(["h264", expect.any(String)]);
    expect(probe.streams[0]?.height).toBe(height);
  }
});

test("clips of a few kilobytes are added", async ({ page }) => {
  await pick(page, [
    { name: "wave.mp4", from: "tiny.mp4" },
    { name: "wink.webm", from: "tiny.webm" },
  ]);
  for (const name of ["wave.mp4", "wink.webm"]) {
    await expect(rowOf(page, { name })).toContainText(copyText("video_add.added"), ENCODING);
  }
});

/** A slow way to the backend, so that a save can be seen and stopped. */
async function slowUploads(page: Page): Promise<void> {
  const session = await page.context().newCDPSession(page);
  await session.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: 200_000,
  });
}

test("a cancel leaves nothing in the album, while shrinking and while saving", async ({ page }) => {
  for (const state of [SHRINKING, copyText("settings.saving")]) {
    if (state !== SHRINKING) {
      await slowUploads(page);
    }
    await pick(page, [{ name: "fog.mp4", from: "full-hd.mp4" }]);
    const row = rowOf(page, { name: "fog.mp4" });
    await expect(row).toContainText(state, ENCODING);
    await row.getByRole("button").click();
    await expect(row).toHaveCount(0);
  }
  await page.reload();
  await expect(page.locator("figure img").first()).toBeVisible();
  await expect(tileOf(page, { name: "fog.mp4" })).toHaveCount(0);
  await expect(page.getByText(CLOSED)).toHaveCount(0);
});

/** Another tab of the same browser, on the same album. */
async function openTab(context: BrowserContext, url: string): Promise<Page> {
  const tab = await context.newPage();
  await tab.goto(url);
  await expect(tab.locator("figure img").first()).toBeVisible(STARTING);
  return tab;
}

/** The names of the locks that tabs of this browser hold. An open tab holds some for as long as it lives. */
function heldLocks(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const { held = [] } = await navigator.locks.query();
    return held.map((lock) => lock.name ?? "");
  });
}

/** Closes a tab that is shrinking a video. Its locks can outlive it for half a second, and until then it counts as open. */
async function closeTab(tab: Page, options: { locks: string[]; other: Page }): Promise<void> {
  const { locks, other } = options;
  expect(locks.length).toBeGreaterThan(0);
  await tab.close();
  await expect
    .poll(async () => (await heldLocks(other)).filter((name) => locks.includes(name)))
    .toEqual([]);
}

test("a second tab leaves the first one's videos alone, and names them once it is gone", async ({
  page,
  context,
}) => {
  await pick(page, [
    { name: "hike.mp4", from: "long.mp4" },
    { name: "camp.mp4", from: "full-hd.mp4" },
  ]);
  await expect(rowOf(page, { name: "hike.mp4" })).toContainText(SHRINKING, ENCODING);
  const locks = await heldLocks(page);
  const second = await openTab(context, page.url());
  await second.waitForTimeout(2000);
  await expect(second.getByText(CLOSED)).toHaveCount(0);
  await closeTab(page, { locks, other: second });
  await second.reload();
  for (const name of ["hike.mp4", "camp.mp4"]) {
    await expect(rowOf(second, { name })).toContainText(CLOSED);
  }
  await second.reload();
  await expect(second.locator("figure img").first()).toBeVisible();
  await expect(second.getByText(CLOSED)).toHaveCount(0);
});

test("a video that landed as the page was closed is in the album, and nothing says otherwise", async ({
  page,
  context,
}) => {
  const landed = Promise.withResolvers<void>();
  // The backend adds the video and answers, and the page is gone before it hears.
  await page.route(
    (url) => url.pathname === "/photos/video",
    async (route) => {
      await route.fetch();
      landed.resolve();
    },
  );
  await pick(page, [
    { name: "boat.mp4", from: "full-hd.mp4" },
    { name: "dock.mp4", from: "corners.mp4" },
  ]);
  await landed.promise;
  const url = page.url();
  await page.close();
  const next = await openTab(context, url);
  await expect(rowOf(next, { name: "dock.mp4" })).toContainText(CLOSED);
  await expect(tileOf(next, { name: "boat.mp4" })).toBeVisible();
  await expect(rowOf(next, { name: "boat.mp4" })).toHaveCount(0);
});

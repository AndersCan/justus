import { writeFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { VIDEO_PROFILES } from "../../packages/core/src/video/profiles.ts";
import { validateVideo } from "../../packages/core/src/video/validate-video.ts";
import { openAlbum, pngOf, runColour } from "../add-photos.ts";
import { copyText } from "../copy.ts";
import { rowOf, seenApp } from "./app/screen.ts";
import { clip } from "./clips.ts";

/** The app itself in Chrome, with videos switched on. Only the answer to a video's upload is made up. */
test.use(seenApp);

interface Upload {
  query: Record<string, string>;
  poster: Buffer;
  video: Buffer;
}

/** Answers each upload like the backend's route and keeps what it got. */
async function takeUploads(page: Page): Promise<Upload[]> {
  const uploads: Upload[] = [];
  await page.route(
    (url) => url.pathname === "/photos/video",
    async (route) => {
      const { searchParams } = new URL(route.request().url());
      const body = route.request().postDataBuffer() ?? Buffer.alloc(0);
      const posterBytes = Number(searchParams.get("poster"));
      uploads.push({
        query: Object.fromEntries(searchParams),
        poster: body.subarray(0, posterBytes),
        video: body.subarray(posterBytes),
      });
      await route.fulfill({ json: { ok: true, id: `video-${uploads.length}` } });
    },
  );
  return uploads;
}

/** A browser that takes its encoder back while the page is out of sight, for the first two tries. */
async function loseEncoderTwice(page: Page): Promise<void> {
  const loss = `
    const lost = new Set();
    const encode = VideoEncoder.prototype.encode;
    VideoEncoder.prototype.encode = function (...args) {
      if (lost.size < 2 || lost.has(this)) {
        lost.add(this);
        throw new DOMException("taken back", "QuotaExceededError");
      }
      return encode.apply(this, args);
    };
  `;
  await page.route(/video-worker/, async (route) => {
    const response = await route.fetch();
    const worker = await response.text();
    await route.fulfill({ response, body: `${loss}${worker}` });
  });
}

interface CheckOptions {
  quality: "default" | "high";
}

function check(upload: Upload, options: CheckOptions) {
  const { video } = upload;
  const file = {
    size: video.length,
    read: async (offset: number, length: number) => video.subarray(offset, offset + length),
  };
  return validateVideo(file, { profile: VIDEO_PROFILES[options.quality] });
}

/** What the page's own policy blocked, in the page and in its workers' requests. */
function watchBlocked(page: Page): string[] {
  const blocked: string[] = [];
  page.on("console", (message) => {
    if (message.text().includes("Content Security Policy")) {
      blocked.push(message.text());
    }
  });
  return blocked;
}

test("a photo and two videos in one pick: the photo first, High on one, the other cancelled", async ({
  page,
}) => {
  const blocked = watchBlocked(page);
  const uploads = await takeUploads(page);
  await openAlbum(page);
  const policy = (await page.request.get("/index.html")).headers()["content-security-policy"];
  expect(policy).toContain("default-src 'self'; script-src 'self';");
  expect(policy).toContain("img-src 'self' data:;");
  const worker = page.waitForEvent("worker");
  const photos = page.locator("figure img");
  const before = await photos.count();
  const photo = test.info().outputPath("with-videos.png");
  writeFileSync(photo, pngOf(...runColour(71)));
  await page
    .locator("input[type=file]")
    .setInputFiles([photo, clip("full-hd.mp4"), clip("fps60.mp4")]);

  expect((await worker).url()).toContain("video-worker");
  const cancelled = rowOf(page, { name: "fps60.mp4" });
  await cancelled.getByRole("button").click();
  await expect(cancelled).toHaveCount(0);
  const kept = rowOf(page, { name: "full-hd.mp4" });
  const high = kept.getByRole("switch");
  await high.click();
  await expect(high).toHaveAttribute("aria-checked", "true");

  await expect(kept).toContainText(copyText("video_add.added"), { timeout: 120_000 });
  const poster = kept.locator("img");
  await expect
    .poll(() => poster.evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBeGreaterThan(0);
  await expect(photos).toHaveCount(before + 1);
  expect(uploads.map(({ query }) => [query.name, query.quality])).toEqual([
    ["full-hd.mp4", "high"],
  ]);
  const [upload] = uploads;
  expect(upload && (await check(upload, { quality: "high" }))).toMatchObject({
    ok: true,
    facts: { width: 1920, height: 1080 },
  });
  expect(upload?.poster.readUInt16BE(0)).toBe(0xffd8);

  expect(blocked).toEqual([]);

  await page.getByRole("button", { name: copyText("gallery.dismiss") }).click();
  await expect(page.locator("[data-video-row]")).toHaveCount(0);
});

test("a video the browser interrupted twice is added after Retry", async ({ page }) => {
  await loseEncoderTwice(page);
  const uploads = await takeUploads(page);
  await openAlbum(page);
  await page.locator("input[type=file]").setInputFiles(clip("fps60.mp4"));
  const video = rowOf(page, { name: "fps60.mp4" });
  await expect(video).toContainText(copyText("video_add.interrupted"), { timeout: 60_000 });
  expect(uploads).toHaveLength(0);

  await video
    .getByRole("button", { name: copyText("video_add.retry_name", { name: "fps60.mp4" }) })
    .click();
  await expect(video).toContainText(copyText("video_add.added"), { timeout: 60_000 });
  const [upload] = uploads;
  expect(upload && (await check(upload, { quality: "default" }))).toMatchObject({ ok: true });
});

test("with large text on a narrow phone, Cancel goes under the words instead of squeezing them", async ({
  page,
}) => {
  await takeUploads(page);
  await page.setViewportSize({ width: 320, height: 640 });
  await openAlbum(page);
  await page.setInputFiles("input[type=file]", clip("fps60.mp4"));
  const row = page.locator("[data-video-row]");
  await expect(row).toBeVisible();
  const cancel = row.getByRole("button").first();
  await expect(cancel).toBeVisible();
  const isBelow = await row.evaluate((node) => {
    const words = node.querySelector("[id^=video-name-]")?.parentElement;
    const button = node.querySelector("button");
    if (!words || !button) return "gone";
    // Android's text size setting: letters and lines grow, spaces do not.
    for (const element of [words, button, ...words.children]) {
      if (element instanceof HTMLElement) element.style.fontSize = "28px";
    }
    return button.getBoundingClientRect().top >= words.getBoundingClientRect().bottom;
  });
  expect(isBelow).toBe(true);
});

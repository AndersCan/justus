import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { VIDEO_PROFILES } from "../../packages/core/src/video/profiles.ts";
import { validateVideo } from "../../packages/core/src/video/validate-video.ts";
import { clip } from "./clips.ts";

const SAVED = path.resolve(import.meta.dirname, "../../test-results/video-out");

const lines = (page: Page) =>
  page.evaluate(() =>
    window.encoderPage.rows().map((row) => `${row.name} ${row.state} ${row.reason ?? row.quality}`),
  );

/** What the stand-in backend received for one entry. */
async function received(id: string, quality: "default" | "high") {
  const video = new Uint8Array(readFileSync(path.join(SAVED, `${id}.mp4`)));
  const poster = readFileSync(path.join(SAVED, `${id}.jpg`));
  const query = JSON.parse(readFileSync(path.join(SAVED, `${id}.json`), "utf8"));
  const file = {
    size: video.length,
    read: async (offset: number, length: number) => video.subarray(offset, offset + length),
  };
  const checked = await validateVideo(file, { profile: VIDEO_PROFILES[quality] });
  return { checked, quality: query.quality, isJpeg: poster.readUInt16BE(0) === 0xffd8 };
}

test("picked videos are shrunk and sent: one switched to High, one cancelled", async ({ page }) => {
  await page.goto("/");
  await page
    .locator("input")
    .setInputFiles([clip("full-hd.mp4"), clip("fps60.mp4"), clip("corners.mp4")]);
  expect(await page.evaluate(() => window.encoderPage.pickInto("home"))).toBe("picked");
  await expect
    .poll(() => lines(page), { intervals: [20] })
    .toEqual([
      "full-hd.mp4 shrinking default",
      "fps60.mp4 waiting default",
      "corners.mp4 waiting default",
    ]);
  await page.evaluate(() => {
    const [first, second] = window.encoderPage.rows();
    window.encoderPage.adding().chooseQuality({ id: first?.id ?? "", quality: "high" });
    window.encoderPage.adding().cancel(second?.id ?? "");
  });
  await expect
    .poll(() => lines(page), { timeout: 120_000 })
    .toEqual([
      "fps60.mp4 notAdded cancelled",
      "full-hd.mp4 added default",
      "corners.mp4 added default",
    ]);
  const fullHd = await received("home-full-hd.mp4", "high");
  const corners = await received("home-corners.mp4", "default");
  expect([fullHd, corners]).toMatchObject([
    { checked: { ok: true, facts: { width: 1920, height: 1080 } }, quality: "high", isJpeg: true },
    {
      checked: { ok: true, facts: { width: 1280, height: 720 } },
      quality: "default",
      isJpeg: true,
    },
  ]);
  const left = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const names: string[] = [];
    async function walk(folder: FileSystemDirectoryHandle) {
      for await (const [name, handle] of folder.entries()) {
        if (handle.kind === "directory") {
          await walk(handle as FileSystemDirectoryHandle);
        } else {
          names.push(name);
        }
      }
    }
    await walk(root);
    return { names, marker: localStorage.getItem("justus:adding-video") };
  });
  expect(left.names.filter((name) => /\.(mp4|jpg)$/.test(name))).toEqual([]);
  expect(left.marker).toBeNull();
});

for (const quality of ["default", "high"] as const) {
  test(`a scene the encoder makes too large is made again until the backend takes it: ${quality}`, async ({
    page,
  }) => {
    await page.goto("/");
    await page.locator("input").setInputFiles([clip("confetti.mp4")]);
    await page.evaluate((folderId) => window.encoderPage.pickInto(folderId), quality);
    await expect
      .poll(() => lines(page), { intervals: [20] })
      .toEqual(["confetti.mp4 shrinking default"]);
    await page.evaluate((chosen) => {
      const [row] = window.encoderPage.rows();
      window.encoderPage.adding().chooseQuality({ id: row?.id ?? "", quality: chosen });
    }, quality);
    await expect
      .poll(() => lines(page), { timeout: 120_000 })
      .toEqual(["confetti.mp4 added default"]);
    // Even at the default's picture no High copy fits, so the video is added as the default.
    const { checked, quality: saved } = await received(`${quality}-confetti.mp4`, "default");
    expect([saved, checked.ok]).toEqual(["default", true]);
    const height = checked.ok ? checked.facts.height : 0;
    /**
     * Up to 538 fits. 48 runs, idle and on four busy cores, gave 484 to 490. Lower means that the size
     * of a stopped encode was guessed wrong: a guess a fifth too low cost a third try, at 380 to 412.
     */
    expect(height).toBeGreaterThan(460);
  });
}

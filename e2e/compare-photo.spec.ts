/**
 * Settings › Advanced › Compare photo quality in the phone apps. The app around the page is played by
 * the spec; the worklet and the photo's files are real.
 *
 *   pnpm test:e2e e2e/compare-photo.spec.ts
 */
import { copyFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { copyText } from "./copy.js";
import { actAsPhoneApp } from "./phone-app.js";

/** The three files an app stages for one photo, where the worklet may read them. */
function stagePhoto() {
  const [path, thumb, original] = ["display", "thumb", "original"].map((version) => {
    const file = resolve(".dev-e2e/cache", `compared-${version}.jpg`);
    copyFileSync(resolve("e2e/fixtures/share-in/share-a.jpg"), file);
    return file;
  });
  return { kind: "photo", path, thumb, original };
}

test("a photo is held against its album copy, and the picked files are deleted", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const picked = stagePhoto();
  await actAsPhoneApp(page, { "media.pickMedia": async () => ({ items: [picked] }) });
  await page.goto("/settings");
  await page.getByText(copyText("settings.advanced"), { exact: true }).click();
  await page.getByText(copyText("compare_photo.compare_photo_quality")).click();
  await page.getByText(copyText("compare_photo.choose_a_photo")).click();

  const stage = page.locator("[data-compare-stage]");
  const inView = stage.locator("img:not([data-hidden])");
  await expect(inView).toHaveAttribute("alt", copyText("compare_photo.album_copy"));
  await stage.scrollIntoViewIfNeeded();
  await stage.hover();
  await page.mouse.down();
  await expect(inView).toHaveAttribute("alt", copyText("compare_photo.original"));
  await page.mouse.up();
  await expect(inView).toHaveAttribute("alt", copyText("compare_photo.album_copy"));

  const files = [picked.path, picked.thumb, picked.original];
  await expect.poll(() => files.filter((file) => file && existsSync(file))).toEqual([]);
});

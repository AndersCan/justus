/**
 * A profile picture from the phone's own picker. The app around the page is played by the spec; the
 * worklet and the photo's files are real.
 *
 *   pnpm test:e2e e2e/profile-picture.spec.ts
 */
import { copyFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { copyText } from "./copy.js";
import { actAsPhoneApp } from "./phone-app.js";

test("the photo picked for a profile picture leaves no file behind", async ({ page }) => {
  const [path, thumb, original] = ["display", "thumb", "original"].map((version) => {
    const file = resolve(".dev-e2e/cache", `profile-${version}.jpg`);
    copyFileSync(resolve("e2e/fixtures/share-in/share-a.jpg"), file);
    return file;
  });
  await actAsPhoneApp(page, {
    "media.pickMedia": async () => ({ items: [{ kind: "photo", path, thumb, original }] }),
  });
  await page.goto("/settings");
  await page.getByText(copyText("settings.add_picture")).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  const files = [path, thumb, original];
  await expect.poll(() => files.filter((file) => file && existsSync(file))).toEqual([]);
});

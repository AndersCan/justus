import { type Locator, expect, test } from "@playwright/test";
import { openAlbum } from "./add-photos.js";
import { copyText } from "./copy.js";
import { actAsPhoneApp } from "./phone-app.js";

test.use({ viewport: { width: 390, height: 844 } });

async function boxOf(shown: Locator) {
  const box = await shown.boundingBox();
  if (!box) throw new Error("not on the page");
  return { top: box.y, bottom: box.y + box.height };
}

test("photos that reach no other app stay picked, and the message stands above the bar", async ({
  page,
}) => {
  // Photos are written as files by the real worklet; no phone is there to open the share sheet.
  await actAsPhoneApp(page, {});
  await openAlbum(page);
  await page.getByRole("button", { name: copyText("album.more_options"), exact: true }).click();
  await page.getByRole("menuitem", { name: copyText("share_photos.pick"), exact: true }).click();
  const unpicked = page.locator('[data-photo-tile][aria-pressed="false"]');
  await unpicked.first().click();
  await unpicked.first().click();

  const bar = page.locator("[data-share-bar]");
  const picked = bar.getByText(copyText("share_photos.picked", { count: 2 }));
  await expect(picked).toBeVisible();
  await bar.getByRole("button", { name: copyText("share_photos.share"), exact: true }).click();

  const message = page.locator(".justus-toast", { hasText: copyText("share_photos.not_shared") });
  await expect(message).toBeVisible({ timeout: 20_000 });
  await expect(picked).toBeVisible();
  await expect
    .poll(async () => (await boxOf(bar)).top - (await boxOf(message)).bottom)
    .toBeGreaterThanOrEqual(8);

  await bar.getByRole("button", { name: copyText("share_photos.cancel"), exact: true }).click();
  await expect(bar).toHaveCount(0);
});

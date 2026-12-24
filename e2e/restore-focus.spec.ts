import { expect, test } from "@playwright/test";
import { copyText } from "./copy.js";

test("Restore on an archived album's page puts focus back on More options", async ({ page }) => {
  await page.goto("/albums");
  await page.getByRole("button", { name: copyText("albums.new_album") }).click();
  const sheet = page.getByRole("dialog", { name: copyText("gallery.start_an_album") });
  await sheet.getByLabel(copyText("albums.album_name")).fill("Focus album");
  await sheet.getByRole("button", { name: copyText("albums.create_album") }).click();
  await expect(page.getByRole("heading", { name: "Focus album" })).toBeVisible({
    timeout: 20_000,
  });
  await page.getByRole("link", { name: copyText("gallery.invite_members") }).click();
  const more = page.getByRole("button", { name: copyText("album.more_options") });
  await more.click();
  await page.getByRole("menuitem", { name: copyText("album.archive") }).click();
  await expect(page).toHaveURL(/\/sharing$/, { timeout: 20_000 });
  await page.locator("summary", { hasText: "Archived" }).click();
  await page.getByRole("link", { name: /^Focus album/ }).click();
  await expect(page.getByRole("heading", { name: "Focus album" })).toBeVisible();
  await more.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem")).toHaveText([copyText("albums.restore_2")]);
  await expect(page.getByRole("menuitem", { name: copyText("albums.restore_2") })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("button", { name: copyText("gallery.add_photos_or_videos") }),
  ).toBeVisible();
  await expect
    .poll(
      () =>
        page.evaluate(
          () => document.activeElement === document.querySelector('[aria-label="More options"]'),
        ),
      { timeout: 3000 },
    )
    .toBe(true);
});

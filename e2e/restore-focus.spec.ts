import { expect, test } from "@playwright/test";
import { copyText } from "./copy.js";
import { pickFromAlbumMenu, startAlbum } from "./album-pages.ts";

test("Restore on an archived album's page keeps focus on the button, which now invites", async ({
  page,
}) => {
  await startAlbum(page, { name: "Focus album" });
  await expect(page.getByRole("heading", { name: "Focus album" })).toBeVisible({
    timeout: 20_000,
  });
  await pickFromAlbumMenu(page, { item: copyText("album.archive") });
  await expect(page).toHaveURL(/\/albums$/, { timeout: 20_000 });
  await page.locator("summary", { hasText: "Archived" }).click();
  await page.getByRole("link", { name: /^Focus album/ }).click();
  const title = page.getByRole("heading", { name: copyText("album.people_title"), level: 1 });
  await expect(title).toBeVisible();
  const restore = page.getByRole("button", { name: copyText("albums.restore_2"), exact: true });
  await restore.focus();
  await page.keyboard.press("Enter");
  const invite = page.getByRole("button", { name: copyText("invite.invite_people"), exact: true });
  await expect(invite).toBeFocused();
});

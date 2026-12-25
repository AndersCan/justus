import { expect, type Page } from "@playwright/test";
import { copyText } from "./copy.js";

/** From an album's People page back to its photos. */
export async function openAlbum(page: Page) {
  await page.locator("[data-back-link]").click();
  await expect(page).toHaveURL(/\/albums\/[^/]+$/, { timeout: 20_000 });
}

interface AlbumMenuPick {
  item: string;
}

/** On an album's page: opens the menu with what can be done with the whole album, and picks `item`. */
export async function pickFromAlbumMenu(page: Page, options: AlbumMenuPick) {
  await page.getByRole("button", { name: copyText("album.more_options") }).click();
  await page.getByRole("menuitem", { name: options.item }).click();
}

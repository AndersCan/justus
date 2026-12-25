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

interface AlbumByName {
  name: string;
}

/** Makes an album from Photos and waits for its page, empty and ready for photos. */
export async function startAlbum(page: Page, options: AlbumByName) {
  await page.goto("/albums");
  await page.getByRole("button", { name: copyText("gallery.new_album"), exact: true }).click();
  const sheet = page.getByRole("dialog", { name: copyText("start_album.start_an_album") });
  await sheet.getByLabel(copyText("start_album.album_name")).fill(options.name);
  await sheet.getByRole("button", { name: copyText("gallery.create_album") }).click();
  await expect(page).toHaveURL(/\/albums\/[^/]+$/, { timeout: 20_000 });
}

/** The card of one album on Albums. */
export function albumCard(page: Page, options: AlbumByName) {
  return page.locator("[data-album-card]", { hasText: options.name });
}

/** From an album's page to its People page. */
export async function openPeople(page: Page) {
  await page.locator("[data-people-link]").click();
  await expect(page).toHaveURL(/\/sharing\/[^/]+$/, { timeout: 20_000 });
}

/** The People page of the album called `name`, by way of Albums. */
export async function openPeopleOf(page: Page, options: AlbumByName) {
  await page.goto("/albums");
  await albumCard(page, options).click();
  await openPeople(page);
}

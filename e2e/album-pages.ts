import { expect, type Locator, type Page } from "@playwright/test";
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

/** In the open sheet for a new album. */
export async function chooseSmallerCopies(page: Page) {
  // The other choice has these words in its own line, so only a name that starts with them counts.
  const copies = page.getByRole("radio", { name: new RegExp(`^${copyText("originals.copies")}`) });
  await copies.click();
  await expect(copies).toHaveAttribute("aria-checked", "true");
}

interface AlbumByName {
  name: string;
}

interface StartAlbumOptions extends AlbumByName {
  /** The button on this page that makes it. Without one: New album on Albums. */
  opener?: Locator;
  /** Smaller copies, for a spec that adds photos: an album of originals, the usual choice, asks before the first. */
  holdsCopies?: true;
}

/** Makes an album from Photos and waits for its page, empty and ready for photos. */
export async function startAlbum(page: Page, options: StartAlbumOptions) {
  const { opener } = options;
  if (opener === undefined) await page.goto("/albums");
  const newAlbum = page.getByRole("button", { name: copyText("gallery.new_album"), exact: true });
  await (opener ?? newAlbum).click();
  const sheet = page.getByRole("dialog", { name: copyText("gallery.new_album") });
  await sheet.getByLabel(copyText("start_album.album_name")).fill(options.name);
  if (options.holdsCopies) await chooseSmallerCopies(page);
  await sheet.getByRole("button", { name: copyText("start_album.create_album") }).click();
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

/** In the full-screen photo: opens its More options menu, and waits until it lists Details. */
export async function openViewerMenu(page: Page) {
  await page.getByRole("button", { name: copyText("lightbox.more_options"), exact: true }).click();
  await expect(viewerItem(page, { id: "lightbox.details" })).toBeVisible();
}

interface ViewerItemOptions {
  /** The copy id of the item: lightbox.details, or lightbox.delete_2 when this person may delete. */
  id: string;
}

/** One item of the open viewer menu. */
export function viewerItem(page: Page, options: ViewerItemOptions): Locator {
  return page.getByRole("menuitem", { name: copyText(options.id), exact: true });
}

interface PickViewerItemOptions extends ViewerItemOptions {}

/** In the full-screen photo: opens its More options menu and picks the item. */
export async function pickViewerItem(page: Page, options: PickViewerItemOptions) {
  await openViewerMenu(page);
  await viewerItem(page, options).click();
}

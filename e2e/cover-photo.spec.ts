import { expect, type Page, test } from "@playwright/test";
import { pickPhotos, pngOf, runColour } from "./add-photos.js";
import { albumCard, openViewerMenu, startAlbum } from "./album-pages.ts";
import { copyText } from "./copy.js";

const ALBUM = { name: "Cover trip" };

function addPhoto(page: Page, options: { name: string; seed: number }) {
  const buffer = pngOf(...runColour(options.seed));
  return pickPhotos(page, { name: options.name, mimeType: "image/png", buffer });
}

function tileOf(page: Page, options: { name: string }) {
  return page.getByRole("button", { name: options.name });
}

/** The item of the open viewer menu that marks the photo. */
function coverItem(page: Page) {
  const name = copyText("lightbox.cover_photo");
  return page.getByRole("menuitemcheckbox", { name, exact: true });
}

function pictureOnCard(page: Page) {
  return albumCard(page, ALBUM).locator("[data-album-cover]");
}

function toAlbums(page: Page) {
  return page.getByRole("link", { name: copyText("gallery.all_albums") }).click();
}

/** The Admin marks a photo in its menu: the album's card shows it instead of the newest, until the mark is off. */
test("the album's card shows the photo the Admin marked, and the newest again without a mark", async ({
  page,
}) => {
  await startAlbum(page, { ...ALBUM, holdsCopies: true });
  await addPhoto(page, { name: "harbour.png", seed: 41 });
  await expect(tileOf(page, { name: "harbour.png" })).toBeVisible({ timeout: 20_000 });
  await addPhoto(page, { name: "sunset.png", seed: 42 });
  await expect(tileOf(page, { name: "sunset.png" })).toBeVisible({ timeout: 20_000 });
  async function keyOf(name: string) {
    return (await tileOf(page, { name }).getAttribute("data-photo-tile")) ?? "";
  }
  const harbour = await keyOf("harbour.png");
  const sunset = await keyOf("sunset.png");

  await toAlbums(page);
  await expect(pictureOnCard(page)).toHaveAttribute("data-album-cover", sunset);

  await albumCard(page, ALBUM).click();
  await tileOf(page, { name: "harbour.png" }).click();
  await openViewerMenu(page);
  await expect(coverItem(page)).not.toBeChecked();
  await coverItem(page).click();
  await expect(page.getByText(copyText("albums.cover_set"))).toBeVisible();
  await openViewerMenu(page);
  await expect(coverItem(page)).toBeChecked();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: copyText("lightbox.close"), exact: true }).click();
  await toAlbums(page);
  await expect(pictureOnCard(page)).toHaveAttribute("data-album-cover", harbour);

  await page.reload();
  await expect(pictureOnCard(page)).toHaveAttribute("data-album-cover", harbour, {
    timeout: 20_000,
  });

  await albumCard(page, ALBUM).click();
  await tileOf(page, { name: "harbour.png" }).click();
  await openViewerMenu(page);
  await coverItem(page).click();
  await expect(page.getByText(copyText("albums.cover_unset"))).toBeVisible();
  await openViewerMenu(page);
  await expect(coverItem(page)).not.toBeChecked();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: copyText("lightbox.close"), exact: true }).click();
  await toAlbums(page);
  await expect(pictureOnCard(page)).toHaveAttribute("data-album-cover", sunset);
});

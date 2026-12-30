import { expect, test, type Page } from "@playwright/test";
import { openAlbum, pickPhotos, pngOf, runColour } from "./add-photos.js";
import { chooseSmallerCopies } from "./album-pages.ts";
import { copyText } from "./copy.js";

const ALBUM = "Copied here";

async function makeAlbum(page: Page) {
  await page.goto("/albums");
  await page.getByRole("button", { name: copyText("gallery.new_album") }).click();
  await page.getByLabel(copyText("start_album.album_name")).fill(ALBUM);
  // An album of originals takes no copies.
  await chooseSmallerCopies(page);
  await page.getByRole("button", { name: copyText("start_album.create_album") }).click();
  await expect(page).toHaveURL(/\/albums\/[^/]+$/, { timeout: 20_000 });
}

/** Copies the open photo to {@link ALBUM} from its ••• menu. */
async function copyOpenPhoto(page: Page) {
  await page.getByRole("button", { name: copyText("lightbox.more_options") }).click();
  await page.getByText(copyText("copy_photos.one_photo"), { exact: true }).click();
  const sheet = page.getByRole("dialog", { name: copyText("copy_photos.title", { count: 1 }) });
  await sheet.getByRole("button", { name: ALBUM }).click();
}

test("a photo you added is copied to another album once", async ({ page }) => {
  await makeAlbum(page);
  const target = page.url();
  await openAlbum(page);
  const photo = { name: "to-copy.png", mimeType: "image/png", buffer: pngOf(...runColour(71)) };
  await pickPhotos(page, [photo]);
  const added = page.getByRole("button", { name: copyText("gallery.view", { name: photo.name }) });
  await added.click({ timeout: 20_000 });

  await copyOpenPhoto(page);
  await expect(
    page.getByText(copyText("copy_photos.copied", { count: 1, album: ALBUM })),
  ).toBeVisible({ timeout: 20_000 });
  await copyOpenPhoto(page);
  await expect(page.getByText(copyText("copy_photos.already_there", { album: ALBUM }))).toBeVisible(
    { timeout: 20_000 },
  );

  await page.goto(target);
  // The dev server starts each album with three sample photos.
  await expect(page.locator("figure img")).toHaveCount(4, { timeout: 20_000 });
  await expect(added).toHaveCount(1);
});

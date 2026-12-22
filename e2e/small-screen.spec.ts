import { expect, type Locator, test } from "@playwright/test";
import { copyText } from "./copy.ts";

/** The narrowest phone, and an album name that does not fit on one line. */
const NAME = "Summer by the lake";

test.use({ viewport: { width: 320, height: 640 } });

/** Whether some of the element's own text is cut off. */
function isCut(element: Locator): Promise<boolean> {
  return element.evaluate((node) => {
    const text = node.shadowRoot?.querySelector("[part~=label]") ?? node;
    return text.scrollWidth > text.clientWidth || text.scrollHeight > text.clientHeight;
  });
}

test("at 320 px the add button names its album in full, and the album card its count", async ({
  page,
}) => {
  await page.goto("/sharing");
  await page.getByLabel(copyText("albums.album_name")).fill(NAME);
  await page.getByRole("button", { name: copyText("albums.create_album") }).click();
  await page.getByRole("link", { name: copyText("album.see_photos_in_this_album") }).click();
  const add = page.locator("[data-add-photos]");
  await expect(add).toContainText(copyText("gallery.add_photos_or_videos_to", { name: NAME }));
  expect(await isCut(add)).toBe(false);

  await page.goto("/albums");
  const countLine = page.locator("[data-album-card]", { hasText: NAME }).locator("p").last();
  // The longest line a card shows, whatever this album holds now.
  await countLine.evaluate((line) => line.prepend("120 photos and 34 videos"));
  expect(await isCut(countLine)).toBe(false);
});

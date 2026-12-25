import { openAlbum } from "./album-pages.ts";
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

test("at 320 px the heading names the album in full, the add button fits, and the card shows the whole count", async ({
  page,
}) => {
  await page.goto("/sharing");
  await page.getByLabel(copyText("albums.album_name")).fill(NAME);
  await page.getByRole("button", { name: copyText("albums.create_album") }).click();
  await expect(page).toHaveURL(/\/sharing\/[^/]+$/);
  const heading = page.getByRole("heading", { level: 1 });
  await expect(heading).toHaveText(copyText("album.people_title"));
  // The longest role: the album page of someone who may add.
  await heading.evaluate((name, role) => {
    const badge = name.nextElementSibling ?? name.parentElement?.querySelector("span");
    if (badge) badge.textContent = role;
  }, copyText("member.role_collaborator"));
  expect(await isCut(heading)).toBe(false);
  await openAlbum(page);
  expect(await isCut(page.getByRole("heading", { name: NAME }))).toBe(false);
  const add = page.locator("[data-add-photos]");
  await expect(add).toContainText(copyText("gallery.add_photos_or_videos"));
  expect(await isCut(add)).toBe(false);

  await page.goto("/albums");
  const countLine = page.locator("[data-album-card]", { hasText: NAME }).locator("p").last();
  // The longest line a card shows, whatever this album holds now.
  await countLine.evaluate((line) => line.prepend("120 photos, 34 videos, "));
  expect(await isCut(countLine)).toBe(false);
});

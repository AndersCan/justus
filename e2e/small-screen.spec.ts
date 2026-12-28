import { openAlbum, openPeople, startAlbum } from "./album-pages.ts";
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
  await startAlbum(page, { name: NAME });
  await openPeople(page);
  const heading = page.getByRole("heading", { level: 1 });
  await expect(heading).toHaveText(copyText("album.people_title"));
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

for (const width of [320, 390]) {
  test(`at ${width} px with text twice as large, the album menu opens, stays on the screen and scrolls`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 568 });
    await startAlbum(page, { name: NAME });
    await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
    await page.getByRole("button", { name: copyText("album.more_options") }).click();
    const last = page.getByRole("menuitem").last();
    await last.scrollIntoViewIfNeeded();
    for (const item of await page.getByRole("menuitem").all()) {
      const box = await item.boundingBox();
      expect(box?.x).toBeGreaterThanOrEqual(0);
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
      expect(await isCut(item)).toBe(false);
      const spill = await item.evaluate((each) => each.scrollHeight - each.clientHeight);
      expect(spill, "words that run into the next line of the menu").toBeLessThanOrEqual(1);
    }
    await expect(last).toBeInViewport({ ratio: 0.9 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  });
}

test("links, tabs and lines that unfold are 44 px high", async ({ page }) => {
  async function heights(selector: string) {
    const all = page.locator(selector).filter({ visible: true });
    await expect(all.first()).toBeVisible();
    return all.evaluateAll((found) => found.map((each) => each.getBoundingClientRect().height));
  }
  await startAlbum(page, { name: NAME });
  await page.goto("/albums");
  expect(Math.min(...(await heights("a.ui-tab, a.ui-tab-selected")))).toBeGreaterThanOrEqual(44);
  await page.goto("/settings/storage");
  const inStorage = await heights("main a");
  expect(Math.min(...inStorage)).toBeGreaterThanOrEqual(44);
  await page.goto("/help");
  expect(Math.min(...(await heights("main a, main summary")))).toBeGreaterThanOrEqual(44);
});

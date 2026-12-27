import { expect, test } from "@playwright/test";
import { copyText } from "./copy.js";
import { openAlbum } from "./add-photos.js";
import { closeFrom, measureStart } from "./closing-start.ts";

/**
 * A tapped photo grows into the viewer and shrinks back. Records the names of
 * every view-transition group while the transition runs.
 */
test("a tapped photo grows into the viewer and shrinks back", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    const w = window as any;
    w.__groups = [];
    const real = document.startViewTransition?.bind(document);
    if (!real) return;
    document.startViewTransition = ((cb: () => void) => {
      const t = real(cb);
      t.ready
        .then(() => {
          for (const a of document.getAnimations()) {
            const name = (a.effect as KeyframeEffect | null)?.pseudoElement;
            if (name?.startsWith("::view-transition-group(")) w.__groups.push(name);
          }
        })
        .catch(() => {});
      return t;
    }) as never;
  });
  await openAlbum(page);
  await page.evaluate(() => ((window as any).__groups = []));
  await page.locator("[data-photo-tile]").first().click();
  await expect(page.locator("[data-controls]")).toHaveAttribute("data-controls", "shown");
  await page.getByRole("button", { name: copyText("add_friend_sheet.close") }).click();
  await expect(page.getByRole("button", { name: copyText("add_friend_sheet.close") })).toHaveCount(
    0,
  );
  await expect(page.locator("[data-photo-tile][data-vt]")).toHaveCount(0);
  const groups = await page.evaluate(() => (window as any).__groups as string[]);
  expect(groups).toContain("::view-transition-group(photo)");
  expect(groups).not.toContain("::view-transition-group(album)");
});

test("closing shrinks the photo itself, without the black around it", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openAlbum(page);
  const tile = page.locator("[data-photo-tile]").first();
  await tile.click();
  await expect(page.locator("[data-open-photo]")).toBeVisible();
  await expect(page.locator("html[data-vt-photo]")).toHaveCount(0);
  const ratio = await tile
    .locator("img")
    .first()
    .evaluate((img: HTMLImageElement) => img.naturalWidth / img.naturalHeight);

  const start = await closeFrom(page);
  expect(start.width / start.height).toBeCloseTo(ratio, 1);
  expect(start.tileCopy).toBe("none");
});

test("opening grows the photo itself, without the black around it", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openAlbum(page);
  const tile = page.locator("[data-photo-tile]").first();
  const ratio = await tile
    .locator("img")
    .first()
    .evaluate((img: HTMLImageElement) => img.naturalWidth / img.naturalHeight);

  const start = await measureStart(page, { act: () => tile.click() });
  // The tile is a square crop, which opens up to the whole photo.
  expect(start.width / start.height).toBeCloseTo(1, 1);
  expect(start.endRatio).toBeCloseTo(ratio, 1);
  expect(start.openTileCopy).toBe("none");
});

test("closing with no tile on screen fades the photo where it is", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openAlbum(page);
  const tile = page.locator("[data-photo-tile]").first();
  await tile.click();
  await expect(page.locator("[data-open-photo]")).toBeVisible();
  await tile.evaluate((el: HTMLElement) => (el.style.display = "none"));

  const start = await closeFrom(page);
  expect(start.oldAnimation).toBe("page-out");
});

import { type Page, expect, test } from "@playwright/test";
import { copyText } from "./copy.js";

test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

const MIDDLE = { x: 195, y: 420 };

interface Pinch {
  from: number;
  to: number;
}

/** Two fingers around the middle of the screen, `from` px apart, moved until they are `to` px apart. */
async function pinch(page: Page, { from, to }: Pinch) {
  const cdp = await page.context().newCDPSession(page);
  function fingers(apart: number) {
    return [-0.5, 0.5].map((side, id) => ({ x: MIDDLE.x + side * apart, y: MIDDLE.y, id }));
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: fingers(from) });
  for (let part = 1; part <= 10; part += 1) {
    const touchPoints = fingers(from + ((to - from) * part) / 10);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints });
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

async function ctrlScroll(page: Page, down: number) {
  await page.mouse.move(MIDDLE.x, MIDDLE.y);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, down);
  await page.keyboard.up("Control");
}

/** How many photos fit in a row, once nothing moves. */
async function perRow(page: Page) {
  await expect(page.locator("html[data-vt-page]")).toHaveCount(0);
  return page.evaluate(() => {
    const grid = document.querySelector("[data-photo-tile]")!.closest(".grid")!;
    return getComputedStyle(grid).gridTemplateColumns.split(" ").length;
  });
}

async function openPhotos(page: Page) {
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: copyText("app.main") }).last();
  await nav.getByRole("link", { name: copyText("app.photos") }).click();
  const views = page.getByRole("navigation", { name: copyText("gallery.show_photos") });
  await views.getByRole("link", { name: copyText("gallery.all"), exact: true }).click();
  await expect(page.locator("[data-photo-tile]").first()).toBeVisible({ timeout: 20_000 });
}

function pageScale(page: Page) {
  return page.evaluate(() => window.visualViewport?.scale);
}

test("two fingers change how many photos are in a row, and the size is kept", async ({ page }) => {
  await openPhotos(page);
  expect(await perRow(page)).toBe(2);

  await pinch(page, { from: 200, to: 140 });
  await expect.poll(() => perRow(page)).toBe(3);
  await pinch(page, { from: 200, to: 140 });
  await expect.poll(() => perRow(page)).toBe(5);
  await pinch(page, { from: 200, to: 140 });
  expect(await perRow(page)).toBe(5);
  await pinch(page, { from: 140, to: 200 });
  await expect.poll(() => perRow(page)).toBe(3);
  expect(await pageScale(page)).toBe(1);

  await page.reload();
  await expect(page.locator("[data-photo-tile]").first()).toBeVisible({ timeout: 20_000 });
  expect(await perRow(page)).toBe(3);
});

test("ctrl+scroll changes the size too; a plain scroll does not", async ({ page }) => {
  await openPhotos(page);
  await ctrlScroll(page, 100);
  await expect.poll(() => perRow(page)).toBe(3);
  await ctrlScroll(page, -100);
  await expect.poll(() => perRow(page)).toBe(2);
  await page.mouse.wheel(0, 100);
  expect(await perRow(page)).toBe(2);
});

test("each photo on screen moves by its own name, and none is left after", async ({ page }) => {
  await page.addInitScript(() => {
    const seen = window as any;
    const real = document.startViewTransition.bind(document);
    document.startViewTransition = ((apply: () => void) => {
      const names = [...document.querySelectorAll<HTMLElement>("[data-photo-tile]")]
        .map((tile) => tile.style.viewTransitionName)
        .filter(Boolean);
      seen.__names = names;
      const transition = real(apply);
      transition.ready.then(
        () => (seen.__ready = true),
        (error: unknown) => (seen.__ready = String(error)),
      );
      return transition;
    }) as never;
  });
  await openPhotos(page);
  await pinch(page, { from: 200, to: 140 });
  await expect.poll(() => page.evaluate(() => (window as any).__ready)).toBe(true);
  const names: string[] = await page.evaluate(() => (window as any).__names);
  expect(names.length).toBeGreaterThan(1);
  expect(new Set(names).size).toBe(names.length);
  expect(await perRow(page)).toBe(3);
  await expect(page.locator('[style*="view-transition-name"]')).toHaveCount(0);
});

test("the photo between the fingers stays there", async ({ page }) => {
  await openPhotos(page);
  // Room to scroll both ways, however few photos there are.
  await page.addStyleTag({ content: "main { padding-block: 1500px !important; }" });
  await page.evaluate(() => {
    const tiles = document.querySelectorAll("[data-photo-tile]");
    const { top } = tiles[tiles.length - 1].getBoundingClientRect();
    window.scrollBy(0, top - 380);
  });
  const photo = page.locator("[data-photo-tile]").last();
  async function spotBetweenFingers() {
    const box = await photo.boundingBox();
    if (!box) throw new Error("the photo has no box");
    return (MIDDLE.y - box.y) / box.height;
  }
  const before = await spotBetweenFingers();
  await pinch(page, { from: 200, to: 140 });
  await expect.poll(() => perRow(page)).toBe(3);
  expect(await spotBetweenFingers()).toBeCloseTo(before, 1);
});

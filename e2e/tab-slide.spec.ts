import { expect, test, type Page } from "@playwright/test";
import { copyText } from "./copy.js";

const tab = (page: Page, name: "app.photos" | "app.sharing" | "app.settings") =>
  page.locator("[data-tab-bar]").getByRole("link", { name: copyText(name) });

/** Records the direction of every slide. */
async function recordSlides(page: Page) {
  await page.addInitScript(() => {
    const w = window as any;
    w.__slides = [];
    const real = document.startViewTransition.bind(document);
    document.startViewTransition = ((cb: () => void) => {
      w.__slides.push(document.documentElement.getAttribute("data-vt-tab"));
      return real(cb);
    }) as never;
  });
  return () => page.evaluate(() => (window as any).__slides as (string | null)[]);
}

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the bottom tabs slide the way the tab lies", async ({ page }) => {
    const slides = await recordSlides(page);
    await page.goto("/albums");
    await tab(page, "app.settings").click();
    await expect(page).toHaveURL(/\/settings$/);
    await tab(page, "app.sharing").click();
    // The address changes a frame before the page does.
    await expect(tab(page, "app.sharing")).toHaveAttribute("aria-current", "page");
    await page.goBack();
    await expect(page).toHaveURL(/\/settings$/);
    await expect.poll(slides).toEqual(["left", "right", "left"]);
    await expect(page.locator("html[data-vt-tab]")).toHaveCount(0);
  });

  test("a second tab tapped during the slide opens", async ({ page }) => {
    await page.goto("/albums");
    const sharing = await tab(page, "app.sharing").boundingBox();
    const settings = await tab(page, "app.settings").boundingBox();
    await page.mouse.click(sharing!.x + 20, sharing!.y + 20);
    await page.waitForFunction(() => document.getAnimations().length > 0);
    await page.mouse.click(settings!.x + 20, settings!.y + 20);
    await expect(page).toHaveURL(/\/settings$/);
    await expect(tab(page, "app.settings")).toHaveAttribute("aria-current", "page");
  });

  test("Reduce motion swaps without a slide", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const slides = await recordSlides(page);
    await page.goto("/albums");
    await tab(page, "app.settings").click();
    await expect(page).toHaveURL(/\/settings$/);
    expect(await slides()).toEqual([]);
  });
});

test("the side menu on a wide screen does not slide", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const slides = await recordSlides(page);
  await page.goto("/albums");
  await page
    .locator("aside")
    .getByRole("link", { name: copyText("app.settings") })
    .click();
  await expect(page).toHaveURL(/\/settings$/);
  expect(await slides()).toEqual([]);
});

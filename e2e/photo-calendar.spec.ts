import { type Page, expect, test } from "@playwright/test";
import { openPhotos, pinch, touchDown } from "./pinch.js";

test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

/** Resolves once no photo moves. */
async function still(page: Page) {
  await expect(page.locator("html[data-vt-page]")).toHaveCount(0);
}

/** The days with photos. */
function days(page: Page) {
  return page.locator("button[data-day]");
}

test("past the smallest photos comes the calendar, and the way back", async ({ page }) => {
  await openPhotos(page);
  for (let step = 0; step < 3; step += 1) {
    await pinch(page, { from: 200, to: 140 });
    await still(page);
  }
  await expect(days(page).first()).toBeVisible();
  await expect(page.locator("figure[data-photo-tile]")).toHaveCount(0);

  await pinch(page, { from: 140, to: 200 });
  await still(page);
  await expect(days(page)).toHaveCount(0);
  await expect(page.locator("figure[data-photo-tile]").first()).toBeVisible();
});

test("a tap on a day shows that day in the grid; the app opens on the grid", async ({ page }) => {
  await openPhotos(page);
  await page.locator("[data-calendar-button]").click();
  await still(page);
  const day = days(page).last();
  const key = await day.getAttribute("data-day");
  await day.click();
  await still(page);
  const landed = page.locator(`figure[data-day="${key}"]`).first();
  await expect(landed).toBeInViewport();
  await expect(landed).toBeFocused();

  await page.locator("[data-calendar-button]").click();
  await expect(days(page).first()).toBeVisible();
  await page.reload();
  await expect(page.locator("figure[data-photo-tile]").first()).toBeVisible({ timeout: 20_000 });
  await expect(days(page)).toHaveCount(0);
});

test("every photo day shows its picture", async ({ page }) => {
  await openPhotos(page);
  await page.locator("[data-calendar-button]").click();
  await still(page);
  const pictures = days(page).locator("img");
  expect(await pictures.count()).toBeGreaterThan(0);
  await expect
    .poll(() => pictures.first().evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
});

test("one pinch goes to the calendar and back without lifting the fingers", async ({ page }) => {
  await openPhotos(page);
  await page.evaluate(() => localStorage.setItem("justus:gallery-density", "dense"));
  await page.reload();
  await expect(page.locator("figure[data-photo-tile]").first()).toBeVisible({ timeout: 20_000 });
  const fingers = await touchDown(page, 300);
  await fingers.moveTo(200);
  await expect(days(page).first()).toBeVisible();
  await still(page);
  await fingers.moveTo(300);
  await expect(page.locator("figure[data-photo-tile]").first()).toBeVisible();
  await fingers.up();
});

test("the focus stays on the calendar button", async ({ page }) => {
  await openPhotos(page);
  const button = page.locator("[data-calendar-button]");
  await button.press("Enter");
  await expect(days(page).first()).toBeVisible();
  await expect(button).toBeFocused();
  await still(page);
  await button.press("Enter");
  await expect(days(page)).toHaveCount(0);
  await expect(button).toBeFocused();
});

test("past the months come the years; a month there opens it, an event opens its photos", async ({
  page,
}) => {
  await openPhotos(page);
  await page.locator("[data-calendar-button]").click();
  await still(page);
  await pinch(page, { from: 200, to: 140 });
  await still(page);
  const months = page.locator("button[data-month]");
  await expect(months.first()).toBeVisible();
  const picture = months.locator("img").first();
  await expect
    .poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);

  const key = await months.last().getAttribute("data-month");
  await months.last().click();
  await still(page);
  await expect(page.locator(`button[data-day^="${key}"]`).first()).toBeInViewport();
  await expect(page.locator("h2[data-photo-group]:focus")).toBeInViewport();

  await page.locator("[data-calendar-look=year]").click();
  await still(page);
  await expect(months.first()).toBeVisible();
  await expect(page.locator("[data-calendar-look=year]")).toBeFocused();
});

test("all years: days take a color, months stand out, and a press opens the month", async ({
  page,
}) => {
  await openPhotos(page);
  await page.locator("[data-calendar-button]").click();
  await still(page);
  await page.locator("[data-calendar-look=years]").click();
  await still(page);
  const day = page.locator("[data-year-strip] [data-day]").first();
  await expect(day).toHaveAttribute("style", /background-color/);

  const month = Number((await day.getAttribute("data-day"))?.slice(5, 7)) - 1;
  const other = (month + 6) % 12;
  await page.locator(`[data-pick-month="${other}"]`).click();
  await expect(page.locator("[data-unpicked] [data-day]").first()).toHaveCSS("opacity", "0.13");
  await page.locator(`[data-pick-month="${other}"]`).click();
  await expect(page.locator("[data-unpicked]")).toHaveCount(0);

  await day.click();
  await still(page);
  await expect(days(page).first()).toBeVisible();
});

test("all years: a finger that slides over a day shows its photo, and opens it when let go", async ({
  page,
}) => {
  await openPhotos(page);
  await page.locator("[data-calendar-button]").click();
  await still(page);
  await page.locator("[data-calendar-look=years]").click();
  await still(page);
  const day = page.locator("[data-year-strip] [data-day]").first();
  const key = await day.getAttribute("data-day");
  const box = await day.boundingBox();
  if (box === null) throw new Error("the day has no box");
  const cdp = await page.context().newCDPSession(page);
  const y = box.y + box.height / 2;
  for (const [type, x] of [
    ["touchStart", box.x + 40],
    ["touchMove", box.x + 20],
    ["touchMove", box.x + 2],
  ] as const) {
    await cdp.send("Input.dispatchTouchEvent", { type, touchPoints: [{ x, y }] });
  }
  await expect(page.locator("[data-day-card] img")).toBeVisible();
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await still(page);
  await expect(page.locator("[data-day-card]")).toHaveCount(0);
  await expect(page.locator(`figure[data-day="${key}"]`).first()).toBeInViewport();
});

test("all years: on a phone the months take two rows, and a slide over them picks the months under the finger", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await openPhotos(page);
  await page.locator("[data-calendar-button]").click();
  await still(page);
  await page.locator("[data-calendar-look=years]").click();
  await still(page);

  const jan = page.locator('[data-pick-month="0"]');
  const jul = page.locator('[data-pick-month="6"]');
  const yOf = async (button: typeof jan) => (await button.boundingBox())?.y;
  expect(await yOf(jan)).not.toBe(await yOf(jul));

  const june = await page.locator('[data-pick-month="5"]').boundingBox();
  const august = await page.locator('[data-pick-month="7"]').boundingBox();
  if (june === null || august === null) throw new Error("a month has no box");
  await page.mouse.move(june.x + june.width / 2, june.y + june.height / 2);
  await page.mouse.down();
  await page.mouse.move(august.x + august.width / 2, august.y + august.height / 2, { steps: 10 });
  await page.mouse.up();
  await still(page);
  for (let month = 0; month < 12; month += 1) {
    const pressed = month >= 5 && month <= 7 ? "true" : "false";
    await expect(page.locator(`[data-pick-month="${month}"]`)).toHaveAttribute(
      "aria-pressed",
      pressed,
    );
  }

  await page.setViewportSize({ width: 1000, height: 800 });
  await still(page);
  expect(await yOf(jan)).toBe(await yOf(jul));
});

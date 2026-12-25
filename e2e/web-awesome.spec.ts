import { expect, type Page, test } from "@playwright/test";
import { copyText } from "./copy.js";

async function expectCreateButton(page: Page) {
  await page.getByRole("button", { name: copyText("gallery.new_album"), exact: true }).click();
  const button = page.getByRole("button", { name: copyText("start_album.create_album") });
  await expect(button).toBeVisible({ timeout: 20_000 });
  // The role query resolves to the real <button> inside the component's shadow DOM.
  const style = await button.evaluate((inner) => {
    const css = getComputedStyle(inner);
    return {
      background: css.backgroundColor,
      color: css.color,
      height: inner.getBoundingClientRect().height,
    };
  });
  expect(style.background).toBe("rgb(189, 74, 34)");
  expect(style.color).toBe("rgb(255, 255, 255)");
  const input = await page.getByLabel(copyText("start_album.album_name")).boundingBox();
  expect(Math.abs(style.height - (input?.height ?? 0))).toBeLessThanOrEqual(1);
}

test("create button is deep coral with white text", async ({ page }) => {
  await page.goto("/albums");
  await expectCreateButton(page);
  const dot = await page
    .locator("svg circle.fill-brand")
    .first()
    .evaluate((c) => getComputedStyle(c).fill);
  expect(dot).toBe("rgb(255, 138, 91)");
});

test.describe("dark", () => {
  test.use({ colorScheme: "dark" });
  test("create button keeps deep coral with white text", async ({ page }) => {
    await page.goto("/albums");
    await expectCreateButton(page);
    const canvas = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(canvas).toBe("rgb(2, 6, 23)");
  });
});

test("no request leaves the device", async ({ page }) => {
  const external: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.protocol === "data:" || url.protocol === "blob:") return;
    if (url.hostname !== "127.0.0.1") external.push(request.url());
  });
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { __csp: string[] }).__csp = seen;
    document.addEventListener("securitypolicyviolation", (e) => seen.push(e.blockedURI));
  });
  await page.goto("/");
  await expect(page.locator("figure img").first()).toBeAttached({ timeout: 20_000 });
  for (const path of ["/sharing", "/settings"]) {
    await page.goto(path);
    await expect(page.getByRole("heading").first()).toBeVisible({ timeout: 20_000 });
  }
  await page.goto("/");
  await expect(page.locator("figure img").first()).toBeAttached({ timeout: 20_000 });
  await page.locator("figure").first().click();
  await page.getByRole("button", { name: copyText("lightbox.more_options") }).click();
  await page.getByRole("menuitem", { name: copyText("album.delete_2") }).click();
  await expect(page.locator("dialog[open]")).toBeVisible({ timeout: 5_000 });
  await page.getByRole("button", { name: copyText("confirm.keep") }).click();
  await expect(page.locator("dialog[open]")).toHaveCount(0, { timeout: 5_000 });
  const violations = await page.evaluate(() => (window as unknown as { __csp: string[] }).__csp);
  expect(external).toEqual([]);
  expect(violations).toEqual([]);
});

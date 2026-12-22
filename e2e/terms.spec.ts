import { expect, test } from "@playwright/test";
import { copyText } from "./copy.js";

// A fresh install: no terms-accepted flag, so the full-screen terms come first on every route.
test.use({ storageState: { cookies: [], origins: [] } });

test("a fresh phone reads the terms and passes them with Agree", async ({ page }) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: copyText("terms.before_you_start") }),
  ).toBeVisible();
  await expect(page.getByRole("navigation", { name: copyText("app.main") })).toHaveCount(0);
  await page.getByRole("button", { name: copyText("terms.agree") }).click();

  await expect(page.getByRole("heading", { name: copyText("terms.before_you_start") })).toHaveCount(
    0,
  );
  expect(await page.evaluate(() => localStorage.getItem("justus:terms-accepted"))).toBe("1");
});

test("the terms do not come back when the app starts again on a new port", async ({ page }) => {
  await page.goto("/");
  const terms = page.getByRole("heading", { name: copyText("terms.before_you_start") });
  await page.getByRole("button", { name: copyText("terms.agree") }).click();
  await expect(terms).toHaveCount(0);

  // A new port is a new origin, with an empty localStorage; both phone apps open /index.html.
  await page.evaluate(() => localStorage.clear());
  await page.goto("/index.html");
  await expect(page.locator("[data-app-shell]")).toBeVisible();
  await expect(terms).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("justus:terms-accepted"))).toBe("1");
});

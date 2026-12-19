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

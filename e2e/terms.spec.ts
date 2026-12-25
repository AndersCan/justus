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

test("an invite link opened before the terms asks only after Agree", async ({ page }) => {
  // The phone has an album, so there is no intro to hold the invite: the terms alone stand before it.
  const code = "a".repeat(64);
  const owner = "b".repeat(64);
  await page.goto(`/join?i=${code}&o=${owner}`);
  const agree = page.getByRole("button", { name: copyText("terms.agree") });
  await expect(agree).toBeVisible();
  await expect(page).toHaveURL(/\/albums$/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await agree.click();
  await expect(
    page.getByRole("dialog", { name: copyText("invite.ask_to_join_unnamed") }),
  ).toBeVisible({ timeout: 15_000 });
});

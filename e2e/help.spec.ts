import { expect, test } from "@playwright/test";
import { copyText } from "./copy.js";

/** Help is a row in Settings, not a tab in the main nav. */
test("Help is reached from Settings, not the main nav", async ({ page }) => {
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: copyText("app.main") }).first();
  await expect(nav.getByRole("link")).toHaveCount(3);
  await expect(nav.getByRole("link", { name: copyText("help.help") })).toHaveCount(0);

  await nav.getByRole("link", { name: copyText("app.settings") }).click();
  await page.getByRole("link", { name: copyText("help.help") }).click();
  await expect(
    page.getByRole("heading", { name: copyText("help.help"), exact: true }),
  ).toBeVisible();
  await expect(nav.getByRole("link", { name: copyText("app.settings") })).toHaveAttribute(
    "aria-current",
    "page",
  );

  await page.getByRole("link", { name: copyText("help.settings") }).click();
  await expect(
    page.getByRole("heading", { name: copyText("app.settings"), exact: true }),
  ).toBeVisible();
});

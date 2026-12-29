/** Settings › Advanced › Live logs opens its own page, and Back returns to Settings. */
import { expect, test } from "@playwright/test";
import { copyText } from "./copy.js";
import { actAsPhoneApp } from "./phone-app.js";

test("the Live logs row opens /settings/log, and Back returns to Settings", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await actAsPhoneApp(page, {});
  await page.goto("/settings");
  await page.getByText(copyText("settings.advanced"), { exact: true }).click();
  await page.getByText(copyText("logs.live_logs"), { exact: true }).click();

  await expect(page).toHaveURL(/\/settings\/log$/);
  await expect(
    page.getByRole("heading", { name: copyText("logs.live_logs"), exact: true }),
  ).toBeVisible();

  await page.getByRole("link", { name: copyText("logs.back_to_settings"), exact: true }).click();
  await expect(page).toHaveURL(/\/settings$/);
});

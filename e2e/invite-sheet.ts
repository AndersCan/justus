import { expect, type Page } from "@playwright/test";
import { copyText } from "./copy.js";

function inviteSheet(page: Page) {
  return page.getByRole("dialog", { name: copyText("invite.invite_people"), exact: true });
}

/** On an album's page with People: opens the sheet with the invite links. */
export async function openInviteSheet(page: Page) {
  await page.locator("[data-invite-open]").click({ timeout: 20_000 });
  await expect(inviteSheet(page)).toBeVisible();
}

/** Closes the invite sheet, so the page under it can be tapped again. */
export async function closeInviteSheet(page: Page) {
  const sheet = inviteSheet(page);
  await sheet.getByRole("button", { name: copyText("invite.close"), exact: true }).click();
  await expect(sheet).toHaveCount(0);
}

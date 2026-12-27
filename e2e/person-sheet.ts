import { expect, type Locator } from "@playwright/test";
import { copyText } from "./copy.js";

/** Taps a person's row on an album's People page and gives their sheet. `row` can be the whole list when it has one person besides you. */
export async function openPersonSheet(row: Locator): Promise<Locator> {
  // 60 s: a row opens once the person's phone has said who it is.
  await row.locator("[data-person-open]").click({ timeout: 60_000 });
  const sheet = row.page().getByRole("dialog");
  await expect(sheet).toBeVisible();
  return sheet;
}

/** The switch that says whether the person can add photos. The sheet can have a second switch, for a home computer. */
export function collaboratorSwitch(sheet: Locator): Locator {
  return sheet.getByRole("switch", { name: copyText("member.role_collaborator"), exact: true });
}

/** The Admin's way to remove someone: their sheet, then Remove. The question that follows is left open. */
export async function askToRemove(row: Locator, options: { album: string }): Promise<void> {
  const sheet = await openPersonSheet(row);
  const remove = copyText("album.remove_from", options);
  await sheet.getByRole("button", { name: remove, exact: true }).click();
}

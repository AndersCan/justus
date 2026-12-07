import { byCopy, copyText } from "../copy.ts";
import { expect, type Page, test } from "@playwright/test";
import { readFileSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

const editsFile = fileURLToPath(new URL("../../test-results/copy-edits.json", import.meta.url));
const TITLE_ID = "intro_cards.no_server_in_the_middle";
const EDITED_TITLE = "Your photos stay between friends";

function readEditsText(): string {
  try {
    return readFileSync(editsFile, "utf8");
  } catch {
    return "";
  }
}

function readEdit(id: string): unknown {
  try {
    return JSON.parse(readEditsText()).edits?.[id];
  } catch {
    return undefined;
  }
}

function title(page: Page) {
  return page.getByRole("heading", { level: 1 });
}

/**
 * The edit mode module loads after the first paint, so one Alt+E can land before its listener exists:
 * press again until the banner shows.
 */
async function enterEditMode(page: Page) {
  const banner = page.getByText(/^Editing text:/);
  await expect(async () => {
    await page.keyboard.press("Alt+KeyE");
    await expect(banner).toBeVisible({ timeout: 500 });
  }).toPass();
}

test.beforeAll(() => {
  rmSync(editsFile, { force: true });
});

test("Alt+E edits a title and a button label in place, keeps Escape and Skip working, and survives reload", async ({
  page,
}) => {
  await page.goto("/");
  await expect(title(page)).toHaveText(copyText(TITLE_ID));

  await enterEditMode(page);
  await title(page).click();
  await page.keyboard.type(EDITED_TITLE);
  await page.keyboard.press("Enter");
  await expect(title(page)).toHaveText(EDITED_TITLE);
  await expect
    .poll(() => readEdit(TITLE_ID))
    .toEqual({ old: copyText(TITLE_ID), new: EDITED_TITLE });

  await byCopy(page, "welcome.skip").click();
  await page.keyboard.type("Later");
  await page.keyboard.press("Enter");
  await expect(byCopy(page, "welcome.skip")).toHaveText("Later");
  await expect
    .poll(() => readEdit("welcome.skip"))
    .toEqual({ old: copyText("welcome.skip"), new: "Later" });
  await expect(title(page)).toHaveText(EDITED_TITLE); // still on the same card

  const beforeEscape = readEditsText();
  await title(page).click();
  await page.keyboard.type("Nope");
  await page.keyboard.press("Escape");
  await expect(title(page)).toHaveText(EDITED_TITLE);
  expect(readEditsText()).toBe(beforeEscape);

  await page.keyboard.press("Alt+KeyE");
  await page.reload();
  await expect(title(page)).toHaveText(EDITED_TITLE);
  await expect(byCopy(page, "welcome.skip")).toHaveText("Later");
  await expect(page.getByText(/^Editing text:/)).toHaveCount(0);

  await byCopy(page, "welcome.skip").click();
  await expect(page.getByText(EDITED_TITLE)).toHaveCount(0);
});

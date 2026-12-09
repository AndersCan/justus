import { expect, type Page, test } from "@playwright/test";
import { readFileSync, rmSync } from "node:fs";
import { copyText } from "../copy.ts";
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

function banner(page: Page) {
  return page.getByText(/^Editing text:/);
}

/** The banner's message after a save: it keeps the role but its first words change. */
function saveMessage(page: Page) {
  return page.getByRole("status").filter({ hasText: /^(Saved|Not saved)/ });
}

async function enterEditMode(page: Page) {
  await page.keyboard.press("Alt+KeyE");
  await expect(banner(page)).toBeVisible();
}

function countPosts(page: Page): { count: () => number } {
  let posts = 0;
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().includes("/__copy-edits")) posts += 1;
  });
  return { count: () => posts };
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

  await page.getByTestId("welcome.skip").click();
  await page.keyboard.type("Later");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("welcome.skip")).toHaveText("Later");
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

  await page.keyboard.press("Alt+KeyE"); // edit mode off
  await expect(banner(page)).toHaveCount(0);
  await title(page).click();
  await page.keyboard.type("Nope");
  await expect(title(page)).toHaveText(EDITED_TITLE); // the click opened no edit

  await page.reload();
  await expect(title(page)).toHaveText(EDITED_TITLE);
  await expect(page.getByTestId("welcome.skip")).toHaveText("Later");
  await expect(banner(page)).toHaveCount(0);

  await page.getByTestId("welcome.skip").click();
  await expect(page.getByRole("heading", { name: EDITED_TITLE })).toHaveCount(0);
});

// These run after the first test, so the title already shows its saved words; they only need it to be on screen.
test("Enter pressed twice saves once", async ({ page }) => {
  await page.goto("/");
  await expect(title(page)).toBeVisible();
  await enterEditMode(page);
  const posts = countPosts(page);
  await title(page).click();
  await page.keyboard.type("Once only");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await expect(saveMessage(page)).toContainText("Saved");
  expect(posts.count()).toBe(1);
});

test("a failed save keeps the text in edit and says why", async ({ page }) => {
  await page.goto("/");
  await expect(title(page)).toBeVisible();
  await enterEditMode(page);
  await page.route("**/__copy-edits", (route) =>
    route.fulfill({ status: 500, json: { error: "disk full" } }),
  );
  await title(page).click();
  await page.keyboard.type("Will not save");
  await page.keyboard.press("Enter");
  await expect(saveMessage(page)).toHaveText(/^Not saved \(disk full\)/);
  await page.keyboard.type(", still editing");
  await expect(title(page)).toHaveText("Will not save, still editing");
  await page.keyboard.press("Escape");
  await page.unroute("**/__copy-edits");
});

import { expect, type Page, test } from "@playwright/test";
import { readFileSync, rmSync } from "node:fs";
import { copyText } from "../copy.ts";
import { fileURLToPath } from "node:url";

const editsFile = fileURLToPath(new URL("../../test-results/copy-edits.json", import.meta.url));
const TITLE_ID = "intro_cards.no_server_in_the_middle";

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

/** Words no earlier run saved, so a repeated run still makes a real change. */
function fresh(words: string): string {
  return `${words} ${test.info().repeatEachIndex}${test.info().retry}`;
}

function title(page: Page) {
  return page.getByRole("heading", { level: 1 });
}

function banner(page: Page) {
  return page.getByRole("status").filter({ hasText: /^Editing text\./ });
}

/** Opens Welcome once the editor module has started, so Alt+E is heard. */
async function openWelcome(page: Page) {
  await page.goto("/");
  await page.waitForFunction(() => document.documentElement.hasAttribute("data-copy-editor"));
  await expect(title(page)).toBeVisible();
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
  const editedTitle = fresh("Your photos stay between friends");
  const later = fresh("Later");
  await openWelcome(page);

  await enterEditMode(page);
  await title(page).click();
  await page.keyboard.type(editedTitle);
  await page.keyboard.press("Enter");
  await expect(title(page)).toHaveText(editedTitle);
  await expect(banner(page)).toContainText(`Saved: "${editedTitle}"`);
  await expect
    .poll(() => readEdit(TITLE_ID))
    .toEqual({ old: copyText(TITLE_ID), new: editedTitle });

  await page.getByTestId("welcome.skip").click();
  await page.keyboard.type(later);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("welcome.skip")).toHaveText(later);
  await expect
    .poll(() => readEdit("welcome.skip"))
    .toEqual({ old: copyText("welcome.skip"), new: later });
  await expect(title(page)).toHaveText(editedTitle); // still on the same card

  const beforeEscape = readEditsText();
  await title(page).click();
  await page.keyboard.type("Nope");
  await page.keyboard.press("Escape");
  await expect(title(page)).toHaveText(editedTitle);
  await expect(banner(page)).toContainText("Cancelled. Nothing changed.");
  expect(readEditsText()).toBe(beforeEscape);

  await page.keyboard.press("Alt+KeyE"); // edit mode off
  await expect(banner(page)).toHaveCount(0);
  await title(page).click();
  await page.keyboard.type("Nope");
  await expect(title(page)).toHaveText(editedTitle); // the click opened no edit

  await page.reload();
  await expect(title(page)).toHaveText(editedTitle);
  await expect(page.getByTestId("welcome.skip")).toHaveText(later);
  await expect(banner(page)).toHaveCount(0);

  await page.getByTestId("welcome.skip").click();
  await expect(page.getByRole("heading", { name: editedTitle })).toHaveCount(0);
});

test("Enter pressed twice saves once", async ({ page }) => {
  const once = fresh("Once only");
  await openWelcome(page);
  await enterEditMode(page);
  const posts = countPosts(page);
  await title(page).click();
  await page.keyboard.type(once);
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await expect(banner(page)).toContainText(`Saved: "${once}"`);
  expect(posts.count()).toBe(1);
});

test("a failed save keeps the text in edit and says why", async ({ page }) => {
  await openWelcome(page);
  await enterEditMode(page);
  await page.route("**/__copy-edits", (route) =>
    route.fulfill({ status: 500, json: { error: "disk full" } }),
  );
  await title(page).click();
  await page.keyboard.type("Will not save");
  await page.keyboard.press("Enter");
  await expect(banner(page)).toContainText(
    "Couldn't save this edit. Your text is still here. Press Enter to try again.",
  );
  await page.keyboard.type(", still editing");
  await expect(title(page)).toHaveText("Will not save, still editing");
  await page.keyboard.press("Escape");
  await page.unroute("**/__copy-edits");
});

test("a second click inside the Skip label being edited does not skip the card", async ({
  page,
}) => {
  await openWelcome(page);
  const before = await title(page).textContent();
  await enterEditMode(page);
  const skip = page.getByTestId("welcome.skip");
  await skip.click(); // opens the edit
  await expect(skip).toHaveAttribute("contenteditable", "true");
  await skip.click(); // move the caret inside the words
  await expect(skip).toHaveAttribute("contenteditable", "true");
  await expect(title(page)).toHaveText(before ?? ""); // still on the same card
  await page.keyboard.press("Escape");
});

test('typing a space in the Skip label ("Later on") being edited does not skip the card', async ({
  page,
}) => {
  await openWelcome(page);
  const before = await title(page).textContent();
  await enterEditMode(page);
  const skip = page.getByTestId("welcome.skip");
  await skip.click();
  await page.keyboard.type("Later on");
  await expect(title(page)).toHaveText(before ?? "");
  await expect(banner(page)).not.toContainText("Cancelled");
  await expect(skip).toHaveText("Later on");
  await page.keyboard.press("Escape");
});

test("a click on the Skip button's padding while editing keeps the typed words", async ({
  page,
}) => {
  await openWelcome(page);
  const before = await title(page).textContent();
  await enterEditMode(page);
  const skip = page.getByTestId("welcome.skip");
  await skip.click();
  await page.keyboard.type("Later on");
  const button = page.getByRole("button").filter({ has: skip });
  await button.click({ position: { x: 2, y: 4 } });
  await expect(title(page)).toHaveText(before ?? "");
  await expect(banner(page)).not.toContainText("Cancelled");
  await expect(skip).toHaveText("Later on");
  await page.keyboard.press("Escape");
});

test("after reload, saved text carries data-copy-edited in edit mode", async ({ page }) => {
  const probe = fresh("Reload probe");
  await openWelcome(page);
  await enterEditMode(page);
  await title(page).click();
  await page.keyboard.type(probe);
  await page.keyboard.press("Enter");
  await expect(banner(page)).toContainText("Saved");
  await expect(title(page)).toHaveAttribute("data-copy-edited", "");
  await page.reload();
  await page.waitForFunction(() => document.documentElement.hasAttribute("data-copy-editor"));
  await expect(title(page)).toHaveText(probe);
  await enterEditMode(page);
  await expect(title(page)).toHaveAttribute("data-copy-edited", "");
});

/** The middle of the empty space between Skip and Next. */
async function gapBesideSkip(page: Page): Promise<{ x: number; y: number }> {
  const skip = page.getByRole("button").filter({ has: page.getByTestId("welcome.skip") });
  const skipBox = await skip.boundingBox();
  const nextBox = await page.getByRole("button", { name: copyText("welcome.next") }).boundingBox();
  if (!skipBox || !nextBox) throw new Error("Skip and Next must be on screen");
  return { x: (skipBox.x + skipBox.width + nextBox.x) / 2, y: skipBox.y + skipBox.height / 2 };
}

test("hovering or clicking the empty space beside Skip outlines and opens nothing", async ({
  page,
}) => {
  await openWelcome(page);
  await enterEditMode(page);
  const gap = await gapBesideSkip(page);
  const tag = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.tagName, gap);
  expect(tag).toBe("DIV");
  const skip = page.getByTestId("welcome.skip");
  const next = page.getByRole("button", { name: copyText("welcome.next") });
  await page.mouse.move(gap.x, gap.y);
  await expect(skip).not.toHaveAttribute("data-copy-hover");
  await expect(next).not.toHaveAttribute("data-copy-hover");
  await page.mouse.click(gap.x, gap.y);
  await expect(skip).not.toHaveAttribute("contenteditable");
  await expect(next).not.toHaveAttribute("contenteditable");
});

test("a click on the empty space beside the button being edited cancels the edit", async ({
  page,
}) => {
  await openWelcome(page);
  await enterEditMode(page);
  const skip = page.getByTestId("welcome.skip");
  const before = await skip.textContent();
  await skip.click();
  await page.keyboard.type("Later on");
  const gap = await gapBesideSkip(page);
  await page.mouse.click(gap.x, gap.y);
  await expect(banner(page)).toContainText("Cancelled");
  await expect(skip).toHaveText(before ?? "");
});

test("spaces typed into a button label being edited are kept", async ({ page }) => {
  const words = fresh("Go on");
  await openWelcome(page);
  await enterEditMode(page);
  // Next is the card's last button; its label is copy() text, so no test id.
  const next = page.getByRole("button").last();
  await next.click();
  await page.keyboard.press("ControlOrMeta+KeyA");
  await page.keyboard.type(words);
  await page.keyboard.press("Enter");
  await expect(next).toHaveText(words);
  await expect
    .poll(() => readEdit("welcome.next"))
    .toEqual({ old: copyText("welcome.next"), new: words });
});

import { expect, type Locator, type Page, test } from "@playwright/test";
import { openPeople, startAlbum } from "./album-pages.ts";
import { copyText } from "./copy.ts";
import { Finger } from "./finger.ts";
import { openInviteSheet } from "./invite-sheet.ts";

/** The invite sheet is about 400 px high and closes past a quarter of that: well past it, and well short. */
const FAR = 220;
const SHORT = 60;

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

/** The invite sheet of a new album, standing still. */
async function inviteSheet(page: Page): Promise<Locator> {
  await startAlbum(page, { name: "Swipe" });
  await openPeople(page);
  await openInviteSheet(page);
  const panel = page.locator("dialog[open] > .ui-sheet");
  await panel.evaluate((element) =>
    Promise.all(element.getAnimations().map((animation) => animation.finished)),
  );
  return panel;
}

async function topOf(panel: Locator): Promise<number> {
  const box = await panel.boundingBox();
  if (box === null) throw new Error("the sheet is not on the page");
  return box.y;
}

function scrolledBy(dialog: Locator): Promise<number> {
  return dialog.evaluate((element) => element.scrollTop);
}

/** Resolves when a scroll has ended at the top. The browser keeps a touch that comes while one still glides. */
function restsAtTop(dialog: Locator): Promise<void> {
  return dialog.evaluate(
    (element) =>
      new Promise<void>((resolve) => {
        element.addEventListener("scrollend", () => {
          if (element.scrollTop === 0) resolve();
        });
      }),
  );
}

/** A finger on the sheet's title. */
async function fingerOnTitle(page: Page): Promise<Finger> {
  const box = await page.locator("dialog[open] h3").boundingBox();
  if (box === null) throw new Error("the sheet has no title");
  return Finger.on(page, { x: box.x + 20, y: box.y + box.height / 2 });
}

test("a sheet follows a finger down and closes, and its opener gets focus back", async ({
  page,
}) => {
  const panel = await inviteSheet(page);
  const home = await topOf(panel);
  const finger = await fingerOnTitle(page);
  await finger.drag({ down: FAR });
  expect(Math.round((await topOf(panel)) - home)).toBe(FAR);

  await finger.letGo();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await expect(page.locator("[data-invite-open]")).toBeFocused();

  // It opens again in its place.
  await openInviteSheet(page);
  await expect.poll(() => topOf(panel)).toBe(home);
});

test("a short pull that rests goes back, and the sheet's buttons still work", async ({ page }) => {
  const panel = await inviteSheet(page);
  const home = await topOf(panel);
  const finger = await fingerOnTitle(page);
  await finger.drag({ down: SHORT });
  // Longer than the time a flick is read over.
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 200)));
  await finger.letGo();
  await expect.poll(() => topOf(panel)).toBe(home);
  await page
    .locator("dialog[open]")
    .getByRole("button", { name: copyText("invite.close"), exact: true })
    .tap();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
});

test("a sheet higher than the screen scrolls back up before a finger can pull it", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 260 });
  await inviteSheet(page);
  const dialog = page.locator("dialog[open]");
  const finger = await Finger.on(page, { x: 20, y: 150 });
  await finger.drag({ down: -100 });
  await finger.letGo();
  await expect.poll(() => scrolledBy(dialog)).toBeGreaterThan(50);

  // Longer than the way up, so it is back at the top however far the page glided on.
  const higher = await Finger.on(page, { x: 20, y: 40 });
  const atTop = restsAtTop(dialog);
  await higher.drag({ down: 210 });
  await higher.letGo();
  await atTop;
  await expect(dialog).not.toHaveAttribute("data-dragged");

  await higher.drag({ down: 210 });
  await expect(dialog).toHaveAttribute("data-dragged");
  await higher.letGo();
  await expect(dialog).toHaveCount(0);
});

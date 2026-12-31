import { expect, type Locator, type Page, test } from "@playwright/test";
import { openAlbum } from "./add-photos.ts";
import { copyText } from "./copy.ts";
import { actAsPhoneApp } from "./phone-app.ts";

/** The safe area a phone reports: the cut-out, the home bar, and the keyboard once it is up. */
interface SafeArea {
  top?: number;
  left?: number;
  right?: number;
  bottom?: number;
}

/** A phone turned on its side: its screen and the safe area it reports. */
interface Phone {
  width: number;
  height: number;
  insets: SafeArea;
}

const WIDE: Phone = { width: 844, height: 390, insets: { left: 59, right: 59, bottom: 21 } };
const SMALL: Phone = { width: 667, height: 375, insets: { top: 24, left: 44 } };
const PHONES = [WIDE, SMALL];

/** A page of the app's navigation, and what is on it once its data is there. */
interface AppPage {
  path: string;
  shows: (page: Page) => Locator;
}

const PAGES: AppPage[] = [
  { path: "/", shows: (page) => page.getByRole("button", { name: "lake.jpg" }) },
  { path: "/albums", shows: (page) => page.locator("[data-album-card]") },
  { path: "/sharing", shows: (page) => page.getByRole("main").getByRole("link") },
  { path: "/settings", shows: (page) => page.getByLabel(copyText("settings.your_name")) },
  { path: "/help", shows: (page) => page.getByRole("heading", { level: 1 }) },
];

test.use({ hasTouch: true });

/** Sets the safe area the browser reports, as a phone's cut-out and home bar do. Call it before the page loads. */
async function setInsets(page: Page, insets: SafeArea): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets });
}

/** Every visible link, button, field and checkbox on the page. */
function controls(page: Page): Locator {
  return page
    .getByRole("link")
    .or(page.getByRole("button"))
    .or(page.getByRole("textbox"))
    .or(page.getByRole("checkbox"))
    .filter({ visible: true });
}

/** The left and right edges of an element on screen. Scrolls it into view first. */
async function sidesOf(locator: Locator): Promise<{ left: number; right: number }> {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  if (box === null) throw new Error(`not on the screen: ${String(locator)}`);
  return { left: box.x, right: box.x + box.width };
}

/** Expects an element to sit between the phone's left and right insets. */
async function expectBesideCutOut(locator: Locator, phone: Phone): Promise<void> {
  const { left, right } = await sidesOf(locator);
  expect(left, `left edge, ${String(locator)}`).toBeGreaterThanOrEqual(phone.insets.left ?? 0);
  expect(right, `right edge, ${String(locator)}`).toBeLessThanOrEqual(
    phone.width - (phone.insets.right ?? 0),
  );
}

/** How wide the page is laid out, which is more than the screen when something spills over. */
function pageWidth(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth);
}

/** The bottom edge of an element on screen, without scrolling it. */
async function bottomOf(locator: Locator): Promise<number> {
  const box = await locator.boundingBox();
  if (box === null) throw new Error(`not on the screen: ${String(locator)}`);
  return box.y + box.height;
}

for (const phone of PHONES) {
  test.describe(`on a ${phone.width} by ${phone.height} phone on its side`, () => {
    test.use({ viewport: { width: phone.width, height: phone.height } });

    test("every visible control on the main pages lies beside the cut-out, and no page is wider than the screen", async ({
      page,
    }) => {
      await setInsets(page, phone.insets);
      for (const { path, shows } of PAGES) {
        await page.goto(path);
        await expect(shows(page).first()).toBeVisible();
        // A control that data replaces while the others are measured starts the round again.
        await expect(async () => {
          for (const control of await controls(page).all()) {
            await expectBesideCutOut(control, phone);
          }
        }).toPass({ timeout: 15_000 });
        expect(await pageWidth(page), `page ${path}`).toBeLessThanOrEqual(phone.width);
      }
    });
  });
}

test.describe(`on a ${WIDE.width} by ${WIDE.height} phone on its side`, () => {
  test.use({ viewport: { width: WIDE.width, height: WIDE.height } });

  test("with the invite link field focused and the keyboard up, the field ends above the keyboard", async ({
    page,
  }) => {
    await setInsets(page, WIDE.insets);
    await page.goto("/sharing");
    const field = page.getByLabel(copyText("albums.invite_link"));
    await field.focus();
    await setInsets(page, { ...WIDE.insets, bottom: 230 });
    await expect.poll(() => bottomOf(field)).toBeLessThanOrEqual(WIDE.height - 230);
  });

  test("the buttons of the share-photos pick bar lie beside the cut-out", async ({ page }) => {
    await actAsPhoneApp(page, {});
    await setInsets(page, WIDE.insets);
    await openAlbum(page);
    await page.getByRole("button", { name: copyText("album.more_options"), exact: true }).click();
    await page.getByRole("menuitem", { name: copyText("share_photos.pick"), exact: true }).click();
    await page.getByRole("button", { pressed: false }).first().click();
    const cancel = page.getByRole("button", { name: copyText("share_photos.cancel"), exact: true });
    const share = page.getByRole("button", { name: copyText("share_photos.share"), exact: true });
    await expect(cancel).toBeVisible();
    await expectBesideCutOut(cancel, WIDE);
    await expectBesideCutOut(share, WIDE);
  });
});

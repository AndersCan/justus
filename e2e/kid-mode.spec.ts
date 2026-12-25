import { expect, type Page, test } from "@playwright/test";
import { isAllowedInKidMode } from "../apps/web/src/kid-mode/allowed-events.ts";
import { copyText } from "./copy.ts";
import { Finger } from "./finger.ts";
import { actAsPhoneApp } from "./phone-app.ts";
import { touchWildly } from "./wild-child.ts";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

/** On each screen. The seeds are fixed, so every run touches the same places. */
const TOUCHES = 35;

const kidModeSwitch = (page: Page) =>
  page
    .locator("[data-kid-mode-card]")
    .getByRole("switch", { name: copyText("kid_mode.only_look") });

/** Every request the page sends to the backend from now on. */
function requestsFrom(page: Page) {
  const sent: { event: string; args: Record<string, unknown> }[] = [];
  page.on("websocket", (socket) => {
    socket.on("framesent", ({ payload }) => {
      const text = payload.toString();
      const header = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
      if (!header.includes('"INVOKE_REQUEST"')) return;
      const { event, args } = JSON.parse(header) as { event: string; args?: object };
      sent.push({ event, args: { ...args } });
    });
  });
  return sent;
}

async function turnOn(page: Page) {
  await page.goto("/settings");
  await kidModeSwitch(page).click();
  await expect(kidModeSwitch(page)).toHaveAttribute("aria-checked", "true");
}

/** Holds the handle until it comes along, then slides it to the end of its track. */
async function holdAndSlide(page: Page) {
  const box = await page.locator("[data-slide-handle]").boundingBox();
  if (box === null) throw new Error("no handle");
  const from = { x: Math.round(box.x + 20), y: Math.round(box.y + 20) };
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove", x: number) =>
    cdp.send("Input.dispatchTouchEvent", { type, touchPoints: [{ x, y: from.y, id: 0 }] });
  await touch("touchStart", from.x);
  await expect(page.locator("[data-slide-track]")).toHaveAttribute("data-hold-slide", "sliding");
  for (let across = 20; across <= 320; across += 20) await touch("touchMove", from.x + across);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

test("a child who touches everything changes nothing, and the same switch turns Kid mode off", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.goto("/albums");
  const cards = page.locator("[data-album-card]");
  // The count under an album is right once its photos are there.
  await expect(cards.first().locator("img").first()).toBeVisible();
  const albumsBefore = await cards.allInnerTexts();
  await turnOn(page);

  const sent = requestsFrom(page);
  await page.goto("/albums");
  await expect(cards.first()).toBeVisible();
  await expect(page.getByRole("button", { name: copyText("gallery.new_album") })).toHaveCount(0);
  await expect(page.getByRole("link", { name: copyText("app.sharing") })).toHaveCount(0);
  await touchWildly(page, { seed: 1, touches: TOUCHES });

  await page.goto("/albums");
  await cards.first().click();
  await expect(page.locator("[data-photo-tile]").first()).toBeVisible();
  await expect(page.locator("[data-add-photos], [data-people-link], wa-dropdown")).toHaveCount(0);
  const albumPath = new URL(page.url()).pathname;
  await touchWildly(page, { seed: 2, touches: TOUCHES });

  await page.goto(albumPath);
  await page.locator("[data-photo-tile]").first().click();
  await expect(page.locator("[data-lightbox]")).toBeVisible();
  await expect(page.locator("[data-lightbox] wa-dropdown")).toHaveCount(0);
  await touchWildly(page, { seed: 3, touches: TOUCHES });

  // Settings, with the slide of a phone without a screen lock under the fingers.
  await page.goto("/settings");
  await expect(page.getByRole("textbox")).toHaveCount(0);
  await kidModeSwitch(page).click();
  await expect(page.locator("[data-slide-track]")).toBeVisible();
  const card = await page.locator("[data-kid-mode-card]").boundingBox();
  await touchWildly(page, { seed: 4, touches: TOUCHES, within: card ?? undefined });

  await page.goto("/settings");
  await expect(kidModeSwitch(page)).toHaveAttribute("aria-checked", "true");
  expect(sent.length).toBeGreaterThan(0);
  expect(sent.filter((request) => !isAllowedInKidMode(request))).toEqual([]);

  await kidModeSwitch(page).click();
  await holdAndSlide(page);
  await expect(kidModeSwitch(page)).toHaveAttribute("aria-checked", "false");
  await page.goto("/albums");
  await expect.poll(() => cards.allInnerTexts()).toEqual(albumsBefore);
});

test("Kid mode outlives a restart, an invite link waits for it, and a keyboard turns it off", async ({
  page,
}) => {
  await turnOn(page);
  // A new launch serves the page from a new port, where only the phone's own copy knows the switch.
  await page.evaluate(() => localStorage.removeItem("justus:kid-mode"));
  await page.goto("/index.html");
  await expect(page.getByRole("link", { name: copyText("app.settings") })).toBeVisible();
  await expect(page.getByRole("link", { name: copyText("app.sharing") })).toHaveCount(0);

  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent("justus:invite", { detail: "not an invite link" }));
  });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.goto("/sharing");
  await expect(page).toHaveURL(/\/albums$/);

  await page.getByRole("link", { name: copyText("app.settings") }).click();
  await kidModeSwitch(page).click();
  const slider = page.getByRole("slider", { name: copyText("kid_mode.slide_label") });
  await slider.press("ArrowRight");
  await expect(kidModeSwitch(page)).toHaveAttribute("aria-checked", "true");
  await slider.press("End");
  await expect(page.getByRole("link", { name: copyText("app.sharing") })).toBeVisible();
  await expect(page.locator("[data-toast-host]")).toContainText(copyText("kid_mode.is_off"));
});

test("the phone asks once for its unlock, waits after a closed one, and then turns Kid mode off", async ({
  page,
}) => {
  let asked = 0;
  let isParent = false;
  await actAsPhoneApp(page, {
    "lock.confirm": () => {
      asked += 1;
      return { available: true, confirmed: isParent };
    },
  });
  await turnOn(page);
  const look = kidModeSwitch(page);
  await look.dblclick();
  const card = page.locator("[data-kid-mode-card]");
  await expect(card).toContainText(copyText("kid_mode.wait_then_try", { seconds: 5 }));
  await expect(look).toBeDisabled();
  await expect(look).toHaveAttribute("aria-checked", "true");
  expect(asked).toBe(1);

  isParent = true;
  await expect(card).toContainText(copyText("kid_mode.what_stops"), { timeout: 10_000 });
  await look.click();
  await expect(look).toHaveAttribute("aria-checked", "false");
  expect(asked).toBe(2);
});

test("letting go early, or a second finger, puts the handle back", async ({ page }) => {
  await turnOn(page);
  await kidModeSwitch(page).click();
  const track = page.locator("[data-slide-track]");
  const box = await page.locator("[data-slide-handle]").boundingBox();
  if (box === null) throw new Error("no handle");
  const finger = await Finger.on(page, { x: Math.round(box.x + 20), y: Math.round(box.y + 20) });
  await finger.drag({ across: 330 });
  await finger.letGo();
  await expect(track).not.toHaveAttribute("data-hold-slide");
  await expect(kidModeSwitch(page)).toHaveAttribute("aria-checked", "true");

  await holdAndSlide(page);
  await expect(kidModeSwitch(page)).toHaveAttribute("aria-checked", "false");
});

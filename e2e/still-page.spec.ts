import { expect, type Locator, type Page, test } from "@playwright/test";
import { pickPhotos, pngOf, runColour } from "./add-photos.ts";
import { startAlbum } from "./album-pages.ts";
import { copyText } from "./copy.ts";

const SCREEN = { width: 390, height: 844 };

/** A phone, where the page is held still behind a sheet. */
test.use({ hasTouch: true, isMobile: true, viewport: SCREEN });

interface Space {
  above: number;
  below: number;
}

/** Makes the page longer than the screen, as with many albums or photos. */
async function addSpace(page: Page, space: Space) {
  const { above, below } = space;
  await page.addStyleTag({
    content: `main::before { content: ""; display: block; height: ${above}px }
      main::after { content: ""; display: block; height: ${below}px }`,
  });
}

function scrolledTo(page: Page) {
  return page.evaluate(() => window.scrollY);
}

interface Place {
  top: number;
}

/** Gives how far the page went, which can be less than asked. */
async function scrollPage(page: Page, place: Place) {
  await page.evaluate(({ top }) => window.scrollTo(0, top), place);
  return scrolledTo(page);
}

/** How far the browser can scroll the page. */
function room(page: Page) {
  return page.evaluate(
    () => document.documentElement.scrollHeight - document.documentElement.clientHeight,
  );
}

/** Notes where the page, its tab bar and its status strip are on the screen in each frame, until `stop` tells the places. */
async function watchPlaces(page: Page) {
  const watched = await page.evaluateHandle(() => {
    const watching = { places: new Set<string>(), isOver: false };
    function note() {
      const parts = ["[data-album-card]", "[data-tab-bar]", "[data-app-shell] > [aria-hidden]"];
      const boxes = parts.map((part) => {
        const box = document.querySelector(part)?.getBoundingClientRect();
        return box && `${Math.round(box.left)} ${Math.round(box.top)} ${Math.round(box.width)}`;
      });
      watching.places.add(boxes.join(" | "));
      if (!watching.isOver) requestAnimationFrame(note);
    }
    note();
    return watching;
  });
  return {
    stop: () =>
      watched.evaluate((watching) => {
        watching.isOver = true;
        return [...watching.places];
      }),
  };
}

/** A click by hand would scroll the button into view first. */
function pressInPlace(button: Locator) {
  return button.evaluate((element) => {
    if (element instanceof HTMLElement) element.click();
  });
}

function newAlbumSheet(page: Page) {
  return page.getByRole("dialog", { name: copyText("gallery.new_album") });
}

async function openNewAlbum(page: Page) {
  const name = copyText("gallery.new_album");
  await pressInPlace(page.getByRole("button", { name, exact: true }));
  await expect(newAlbumSheet(page).getByRole("textbox")).toBeFocused();
}

async function cancelNewAlbum(page: Page) {
  await newAlbumSheet(page)
    .getByRole("button", { name: copyText("invite.cancel") })
    .click();
  await expect(newAlbumSheet(page)).toHaveCount(0);
}

/** Two frames: what the browser does by itself after a change is done. */
function settled(page: Page) {
  return page.evaluate(
    () =>
      new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(resolve));
      }),
  );
}

for (const { where, space, top } of [
  { where: "scrolled to its middle", space: { above: 900, below: 900 }, top: 800 },
  { where: "scrolled to its end", space: { above: 1500, below: 0 }, top: 9999 },
  { where: "that is not scrolled", space: { above: 0, below: 900 }, top: 0 },
]) {
  test(`a page ${where} does not move when a sheet opens or closes, and cannot scroll behind it`, async ({
    page,
  }) => {
    await page.goto("/albums");
    await expect(page.locator("[data-album-card]").first()).toBeVisible({ timeout: 20_000 });
    await addSpace(page, space);
    const before = await scrollPage(page, { top });
    const places = await watchPlaces(page);
    await openNewAlbum(page);
    expect(await room(page)).toBe(0);
    await cancelNewAlbum(page);
    await settled(page);
    expect(await places.stop()).toHaveLength(1);
    expect(await scrolledTo(page)).toBe(before);
    expect(await room(page)).toBeGreaterThan(0);
  });
}

test("a page that gets longer or shorter behind a sheet has its place, or its new end, after", async ({
  page,
}) => {
  await page.goto("/albums");
  await expect(page.locator("[data-album-card]").first()).toBeVisible({ timeout: 20_000 });
  await addSpace(page, { above: 900, below: 900 });
  // From the end, for the albums of other tests make the page longer.
  const before = await scrollPage(page, { top: (await room(page)) - 100 });
  await openNewAlbum(page);
  await addSpace(page, { above: 900, below: 2000 });
  await cancelNewAlbum(page);
  expect(await scrolledTo(page)).toBe(before);
  // To the end of the longer page, which no album count can put the place past.
  await scrollPage(page, { top: 9999 });

  await openNewAlbum(page);
  await addSpace(page, { above: 200, below: 0 });
  await settled(page);
  const end = await page.evaluate(() => {
    const shell = document.querySelector("[data-app-shell]");
    return shell && Math.round(shell.getBoundingClientRect().bottom - window.innerHeight);
  });
  expect(end).toBe(0);
  await cancelNewAlbum(page);
  expect(await scrolledTo(page)).toBe(await room(page));
});

test("a page that gets shorter in the moment its sheet closes shows its new end", async ({
  page,
}) => {
  await page.goto("/albums");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 20_000 });
  await addSpace(page, { above: 900, below: 900 });
  await scrollPage(page, { top: await room(page) });
  await openNewAlbum(page);
  const cancel = newAlbumSheet(page).getByRole("button", { name: copyText("invite.cancel") });
  await cancel.evaluate((button) => {
    const shorter = document.createElement("style");
    shorter.textContent =
      "main::before { height: 200px !important } main::after { height: 0 !important }";
    document.head.append(shorter);
    if (button instanceof HTMLElement) button.click();
  });
  await expect(newAlbumSheet(page)).toHaveCount(0);
  await settled(page);
  expect(await scrolledTo(page)).toBe(await room(page));
  expect(
    await page.evaluate(
      () => document.querySelector("[data-app-shell]")?.getAttribute("style") ?? "",
    ),
  ).not.toContain("fixed");
});

/** Notes how far the page is scrolled each time something gets focus, and each time focus is asked for without a scroll. */
async function watchFocus(page: Page) {
  const watched = await page.evaluateHandle(() => {
    const noted: string[] = [];
    const { focus } = HTMLElement.prototype;
    HTMLElement.prototype.focus = function (options) {
      focus.call(this, options);
      if (options?.preventScroll) {
        noted.push(`${this.localName} asked in place at ${window.scrollY}`);
      }
    };
    document.addEventListener("focusin", ({ target }) => {
      if (target instanceof HTMLElement) noted.push(`${target.localName} at ${window.scrollY}`);
    });
    return noted;
  });
  return { told: () => watched.jsonValue() };
}

for (const { where, top, noted } of [
  { where: "scrolled", top: 800, noted: ["input at 0", "input asked in place at 0"] },
  { where: "unscrolled", top: 0, noted: ["input at 0"] },
]) {
  test(`with the page ${where} a sheet's field gets focus once the page is held at 0`, async ({
    page,
  }) => {
    await page.goto("/albums");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 20_000 });
    await addSpace(page, { above: 900, below: 900 });
    await scrollPage(page, { top });
    const focus = await watchFocus(page);
    await openNewAlbum(page);
    expect(await focus.told()).toEqual(noted);
  });
}

test("two quick taps on a scrolled page open one sheet", async ({ page }) => {
  await page.goto("/albums");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 20_000 });
  await addSpace(page, { above: 900, below: 900 });
  const button = page.getByRole("button", { name: copyText("gallery.new_album"), exact: true });
  await button.evaluate((element) => element.scrollIntoView({ block: "center" }));
  expect(await scrolledTo(page)).toBeGreaterThan(0);
  const box = await button.boundingBox();
  expect(box).not.toBeNull();
  if (box === null) return;
  const { x, y, width, height } = box;
  const middle = { x: x + width / 2, y: y + height / 2 };
  await Promise.all([
    page.touchscreen.tap(middle.x, middle.y),
    page.touchscreen.tap(middle.x, middle.y),
  ]);
  await expect(newAlbumSheet(page)).toHaveCount(1);
  await settled(page);
  await expect(newAlbumSheet(page)).toHaveCount(1);
});

test("a second tap that lands as the sheet opens, at the same point, leaves it open", async ({
  page,
}) => {
  await page.goto("/albums");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 20_000 });
  await addSpace(page, { above: 900, below: 900 });
  const button = page.getByRole("button", { name: copyText("gallery.new_album"), exact: true });
  await button.evaluate((element) => element.scrollIntoView({ block: "center" }));
  const box = await button.boundingBox();
  expect(box).not.toBeNull();
  if (box === null) return;
  const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  // Both taps run in the page: the second is sent the moment the sheet is open, however slow the runner is.
  await page.evaluate(({ x, y }) => {
    function tapAt() {
      const target = document.elementFromPoint(x, y);
      if (target === null) throw new Error("nothing under the tap");
      for (const type of ["pointerdown", "pointerup", "click"]) {
        target.dispatchEvent(
          new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y }),
        );
      }
    }
    function waitForSheet(started: number): Promise<void> {
      if (document.querySelector("dialog[open]") !== null) {
        tapAt();
        return Promise.resolve();
      }
      if (performance.now() - started > 10_000) {
        return Promise.reject(new Error("the sheet did not open"));
      }
      return new Promise((resolve) => setTimeout(resolve, 0)).then(() => waitForSheet(started));
    }
    tapAt();
    return waitForSheet(performance.now());
  }, point);
  await expect(newAlbumSheet(page)).toHaveCount(1);
  await settled(page);
  await expect(newAlbumSheet(page)).toHaveCount(1);
  await expect(newAlbumSheet(page)).toBeVisible();
});

/** With a photo open: the sheet with its details. */
async function openDetails(page: Page) {
  await page.getByRole("button", { name: copyText("lightbox.more_options") }).click();
  await pressInPlace(page.getByRole("menuitem", { name: copyText("lightbox.details") }));
  const sheet = page.getByRole("dialog", { name: copyText("lightbox.details") });
  await expect(sheet).toBeVisible();
  return sheet;
}

test("photos that land above, behind an open photo with a sheet, leave its tile where it is", async ({
  page,
}) => {
  await startAlbum(page, { name: "Landing", holdsCopies: true });
  const tiles = page.locator("[data-photo-tile]");
  await expect(tiles.first()).toBeAttached({ timeout: 20_000 });
  await addSpace(page, { above: 600, below: 1500 });
  const count = await tiles.count();
  const key = await tiles.last().getAttribute("data-photo-tile");
  const tile = page.locator(`[data-photo-tile="${key}"]`);
  await tile.evaluate((element) => {
    window.scrollTo(0, element.getBoundingClientRect().top + window.scrollY - 200);
  });
  function topOfTile() {
    return tile.evaluate((element) => Math.round(element.getBoundingClientRect().top));
  }
  await tile.click();
  const sheet = await openDetails(page);
  const before = await topOfTile();
  // The viewer's menu stands in the page until it has faded.
  await expect.poll(() => room(page)).toBe(0);

  await pickPhotos(
    page,
    [11, 12, 13].map((salt) => ({
      name: `land-${salt}.png`,
      mimeType: "image/png",
      buffer: pngOf(...runColour(salt)),
    })),
  );
  await expect(tiles).toHaveCount(count + 3, { timeout: 20_000 });
  await expect.poll(topOfTile).toBe(before);

  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await settled(page);
  expect(await topOfTile()).toBe(before);
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-lightbox]")).toHaveCount(0);
  await settled(page);
  expect(await topOfTile()).toBe(before);
});

test("photos that go above, behind an open photo with a sheet at the page's end, leave its tile where it is", async ({
  page,
}) => {
  await startAlbum(page, { name: "Going", holdsCopies: true });
  const tile = page.locator("[data-photo-tile]").last();
  await expect(tile).toBeAttached({ timeout: 20_000 });
  await addSpace(page, { above: 1500, below: 0 });
  await scrollPage(page, { top: 9999 });
  function topOfTile() {
    return tile.evaluate((element) => Math.round(element.getBoundingClientRect().top));
  }
  await tile.click();
  const sheet = await openDetails(page);
  const before = await topOfTile();

  await tile.evaluate((element) => {
    const shorter = document.createElement("style");
    shorter.textContent = "main::before { height: 1000px }";
    document.head.append(shorter);
    // The grid is drawn again in the same step, before the browser tells of the new height.
    element.toggleAttribute("data-drawn-again");
  });
  await settled(page);
  expect(await topOfTile()).toBe(before);

  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await settled(page);
  expect(await topOfTile()).toBe(before);
});

test("a link that opens Albums with a sheet over it finds Albums where it was", async ({
  page,
}) => {
  await page.goto("/albums");
  const card = page.locator("[data-album-card]").first();
  await expect(card).toBeVisible({ timeout: 20_000 });
  await addSpace(page, { above: 900, below: 1500 });
  const before = await scrollPage(page, { top: 300 });
  await pressInPlace(card);
  await expect(page).toHaveURL(/\/albums\/[^/]+$/);
  await expect(page.locator("[data-photo-tile]").first()).toBeAttached();
  await settled(page);
  expect(await scrollPage(page, { top: 1500 })).toBe(1500);

  const code = "a".repeat(64);
  await page.evaluate((detail) => {
    window.dispatchEvent(new CustomEvent("justus:invite", { detail }));
  }, `justus://join?b=${code}&m=${code}&n=Mac`);
  await expect(page).toHaveURL(/\/albums$/);
  const sheet = page.getByRole("dialog");
  await expect(sheet).toBeVisible();
  await expect(card).toBeAttached();
  await settled(page);
  await sheet.locator("[data-dismiss]").click();
  await expect(sheet).toHaveCount(0);
  await expect.poll(() => scrolledTo(page)).toBe(before);
});

test("Back with a sheet open, and an album made from its sheet, find Albums where it was", async ({
  page,
}) => {
  await page.goto("/");
  const views = page.getByRole("navigation", { name: copyText("gallery.show_photos") });
  await views.getByRole("link", { name: copyText("gallery.albums") }).click();
  await expect(page).toHaveURL(/\/albums$/);
  await addSpace(page, { above: 900, below: 900 });
  const before = await scrollPage(page, { top: 800 });

  await openNewAlbum(page);
  const sheet = newAlbumSheet(page);
  await sheet.getByLabel(copyText("start_album.album_name")).fill("From below");
  await sheet.getByRole("button", { name: copyText("start_album.create_album") }).click();
  await expect(page).toHaveURL(/\/albums\/[^/]+$/, { timeout: 20_000 });
  await expect.poll(() => scrolledTo(page)).toBe(0);
  await page.goBack();
  await expect(page).toHaveURL(/\/albums$/);
  await expect.poll(() => scrolledTo(page)).toBe(before);

  await openNewAlbum(page);
  await page.goBack();
  await expect(page).toHaveURL(/8090\/$/);
  await expect(sheet).toHaveCount(0);
  // The page that comes is free to scroll.
  await expect.poll(() => room(page)).toBeGreaterThan(0);
});

test.describe("on a wide screen", () => {
  test.use({ viewport: { width: 820, height: 1180 } });
  test("the page stays as it is behind a sheet", async ({ page }) => {
    await page.goto("/albums");
    await expect(page.locator("[data-album-card]").first()).toBeVisible({ timeout: 20_000 });
    await addSpace(page, { above: 900, below: 900 });
    const before = await scrollPage(page, { top: 800 });
    const wasRoom = await room(page);
    await openNewAlbum(page);
    expect(await room(page)).toBe(wasRoom);
    expect(await scrolledTo(page)).toBe(before);
    await cancelNewAlbum(page);
    expect(await scrolledTo(page)).toBe(before);
  });
});

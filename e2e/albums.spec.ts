import { albumCard, openAlbum, openPeople, pickFromAlbumMenu, startAlbum } from "./album-pages.ts";
import { expect, type Page, test } from "@playwright/test";
import { pickPhotos, pngOf, runColour } from "./add-photos.js";
import { copyText } from "./copy.js";
import { closeInviteSheet, openInviteSheet } from "./invite-sheet.ts";

/**
 * Albums are made and found under Photos: a new album opens empty, the All tab keeps showing every
 * photo, and the Albums tab narrows the grid to one album. Ends on the seed album so later specs
 * add photos there.
 */
test("a new album opens ready for photos; All shows every photo; Albums narrows to one", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator("figure img").first()).toBeAttached({ timeout: 20_000 });
  const total = await page.locator("figure img").count();

  await page.goto("/albums");
  const seed = page.locator("[data-album-card]");
  await expect(seed).toHaveCount(1, { timeout: 20_000 });
  await expect(seed).toContainText(copyText("gallery.only_you"));
  const seedName = (await seed.locator("p").first().innerText()).trim();

  await startAlbum(page, { name: "Trip 2026", holdsCopies: true });
  await expect(
    page.getByRole("button", { name: copyText("gallery.add_photos_or_videos") }),
  ).toBeVisible();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: copyText("gallery.add_photos_or_videos") }).click();
  expect((await chooser).isMultiple()).toBe(true);
  await pickPhotos(page, {
    name: "trip.png",
    mimeType: "image/png",
    buffer: pngOf(...runColour(3)),
  });
  await expect(page).toHaveURL(/\/albums\/[^/]+$/, { timeout: 20_000 });
  await expect(page.getByRole("heading", { name: "Trip 2026" })).toBeVisible({ timeout: 20_000 });
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.getByRole("link", { name: copyText("gallery.invite_members"), exact: true }).click();
  await expect(page).toHaveURL(/\/sharing\/[^/]+$/, { timeout: 20_000 });
  await openInviteSheet(page);
  await page
    .getByRole("button", { name: copyText("invite.copy_invite_link"), exact: true })
    .click();
  await expect(page.getByText(copyText("invite.invite_link_copied"))).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(
    /^https:\/\/anderscan\.github\.io\/justus\/join\/#i=/,
  );
  await closeInviteSheet(page);
  await openAlbum(page);
  await expect(page).toHaveURL(/\/albums\/[^/]+$/, { timeout: 20_000 });
  // A new album gets the same sample photos as the seed album, plus the one added above.
  const inTrip = total + 1;
  await expect(page.locator("figure img")).toHaveCount(inTrip, { timeout: 20_000 });

  await page.getByRole("link", { name: copyText("gallery.all_albums") }).click();
  const views = page.getByRole("navigation", { name: copyText("gallery.show_photos") });
  await views.getByRole("link", { name: copyText("gallery.all"), exact: true }).click();
  await expect(page.locator("figure img")).toHaveCount(total + inTrip, { timeout: 20_000 });

  await views.getByRole("link", { name: copyText("gallery.added_by_me") }).click();
  await expect(page.locator("figure img").first()).toBeAttached({ timeout: 20_000 });

  await views.getByRole("link", { name: copyText("gallery.albums") }).click();
  const albums = page.getByRole("list", { name: copyText("gallery.albums") });
  await expect(
    albums.getByRole("link", {
      name: copyText("gallery.photo_2", {
        name: "Trip 2026",
        items: copyText("count.photos", { photos: inTrip }),
      }),
    }),
  ).toBeVisible();
  await albums.getByRole("link", { name: new RegExp(`^${seedName}, `) }).click();
  await expect(page.getByRole("heading", { name: seedName })).toBeVisible({ timeout: 20_000 });
  await expect(page.locator("figure img")).toHaveCount(total, { timeout: 20_000 });
});

test("New album in Photos names the album in place and opens it", async ({ page }) => {
  await page.goto("/albums");
  await page.getByRole("button", { name: copyText("gallery.new_album") }).click();
  const sheet = page.getByRole("dialog", { name: copyText("gallery.start_an_album") });
  await sheet.getByLabel(copyText("start_album.album_name")).fill("Garden");
  await sheet.getByRole("button", { name: copyText("start_album.create_album") }).click();

  await expect(page).toHaveURL(/\/albums\/[^/]+$/, { timeout: 20_000 });
  await expect(page.getByRole("heading", { name: "Garden" })).toBeVisible({ timeout: 20_000 });
});

interface VisiblePart {
  height: number;
  offsetTop?: number;
}

/** A browser on a computer has no on-screen keyboard, so the page is told what a phone tells it. */
function showVisible(page: Page, visible: VisiblePart) {
  return page.evaluate(({ height, offsetTop = 0 }) => {
    const area = window.visualViewport;
    if (area === null) throw new Error("no visual viewport");
    Object.defineProperty(area, "height", { configurable: true, value: height });
    Object.defineProperty(area, "offsetTop", { configurable: true, value: offsetTop });
    area.dispatchEvent(new Event("resize"));
  }, visible);
}

test("New album stays above the on-screen keyboard and goes back down when it closes", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/albums");
  await page.getByRole("button", { name: copyText("gallery.new_album") }).click();
  const sheet = page.getByRole("dialog", { name: copyText("gallery.start_an_album") });
  const field = sheet.getByLabel(copyText("start_album.album_name"));
  await expect(field).toBeFocused();

  async function bottomOf(locator: typeof field) {
    const box = await locator.boundingBox();
    if (box === null) throw new Error("not on screen");
    return box.y + box.height;
  }
  const create = sheet.getByRole("button", { name: copyText("start_album.create_album") });

  await showVisible(page, { height: 500 });
  expect(await bottomOf(field)).toBeLessThan(500);
  expect(await bottomOf(create)).toBeLessThan(500);
  await expect(field).toBeFocused();

  await showVisible(page, { height: 844 });
  expect(await bottomOf(create)).toBeGreaterThan(700);
});

for (const { width, offsetTop } of [
  { width: 393, offsetTop: 0 },
  // The sheet is as wide as this phone.
  { width: 375, offsetTop: 120 },
]) {
  test(`at ${width} px, New album's surface goes on behind the on-screen keyboard, page moved ${offsetTop} px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 852 });
    await page.goto("/albums");
    await page.getByRole("button", { name: copyText("gallery.new_album") }).click();
    const sheet = page.getByRole("dialog", { name: copyText("gallery.start_an_album") });
    const field = sheet.getByLabel(copyText("start_album.album_name"));
    await expect(field).toBeFocused();
    // The sheet comes in from below.
    await sheet.evaluate((dialog) =>
      Promise.all(dialog.getAnimations({ subtree: true }).map((rise) => rise.finished)),
    );

    /** What shows from the end of the visible part down to the end of the page. */
    function behindKeyboard(visibleEnd: number) {
      return sheet.evaluate((dialog, from) => {
        const panel = dialog.firstElementChild;
        if (panel === null) throw new Error("no panel");
        const { left, right } = panel.getBoundingClientRect();
        const points = [from + 2, from + 60, window.innerHeight - 2].flatMap((y) =>
          [left + 2, (left + right) / 2, right - 2].map((x) => document.elementFromPoint(x, y)),
        );
        return points.every((at) => at === panel) ? "sheet" : "page";
      }, visibleEnd);
    }
    /** How far the sheet and the page can scroll. */
    function scrollRoom() {
      return sheet.evaluate((dialog) => ({
        sheet: dialog.scrollHeight - dialog.clientHeight,
        sideways: dialog.scrollWidth - dialog.clientWidth,
        page: document.documentElement.scrollHeight,
      }));
    }
    function panelPlace() {
      return sheet.evaluate((dialog) => dialog.firstElementChild?.getBoundingClientRect().toJSON());
    }
    const closed = await panelPlace();
    const room = await scrollRoom();
    expect(room).toMatchObject({ sheet: 0, sideways: 0 });

    await showVisible(page, { height: 456, offsetTop });
    expect(await behindKeyboard(offsetTop + 456)).toBe("sheet");
    expect(await scrollRoom()).toEqual(room);

    // Larger text or a smaller phone: the sheet scrolls, and its last button still comes above the keyboard.
    await showVisible(page, { height: 200, offsetTop });
    const create = sheet.getByRole("button", { name: copyText("start_album.create_album") });
    await create.evaluate((button) => button.scrollIntoView({ block: "nearest" }));
    const box = await create.boundingBox();
    if (box === null) throw new Error("not on screen");
    expect(box.y + box.height).toBeLessThanOrEqual(offsetTop + 200);
    expect(await behindKeyboard(offsetTop + 200)).toBe("sheet");

    await showVisible(page, { height: 852 });
    expect(await panelPlace()).toEqual(closed);
    expect(await scrollRoom()).toEqual(room);
  });
}

/** What an iPhone fills the screen with past the end of the page: the body's colour, or else the root's. */
function colourPastEnd(page: Page) {
  return page.evaluate(() => {
    const [root, body] = [document.documentElement, document.body].map(
      (part) => getComputedStyle(part).backgroundColor,
    );
    return body === "rgba(0, 0, 0, 0)" ? root : body;
  });
}

for (const { width, height, isSheetAtKeyboard } of [
  { width: 440, height: 956, isSheetAtKeyboard: true },
  { width: 820, height: 1180, isSheetAtKeyboard: false },
]) {
  const outcome = isSheetAtKeyboard
    ? "New album's colour goes on past it"
    : "nothing past it changes";
  test(`at ${width} px, with the page at its end, ${outcome}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/albums");
    const pageColour = await colourPastEnd(page);
    await page.getByRole("button", { name: copyText("gallery.new_album") }).click();
    const sheet = page.getByRole("dialog", { name: copyText("gallery.start_an_album") });
    await expect(sheet.getByLabel(copyText("start_album.album_name"))).toBeFocused();
    await sheet.evaluate((dialog) =>
      Promise.all(dialog.getAnimations({ subtree: true }).map((rise) => rise.finished)),
    );
    // Makes the page longer than the screen, as with many albums, and scrolls it to its end.
    const end = await page.evaluate(() => {
      const main = document.querySelector("main");
      if (main === null) throw new Error("no page");
      main.style.minHeight = "2000px";
      window.scrollTo(0, 9999);
      return window.scrollY;
    });
    expect(end).toBeGreaterThan(0);
    /** The page behind, above the sheet. */
    function aboveSheet() {
      return page.screenshot({ clip: { x: 0, y: 0, width, height: 100 } });
    }
    /** Where the sheet's surface and its field are from side to side. */
    function sides() {
      return sheet.evaluate((dialog) => {
        const [panel, input] = [dialog.firstElementChild, dialog.querySelector("input")].map(
          (part) => part?.getBoundingClientRect(),
        );
        return {
          panel: [panel?.left, panel?.right],
          field: [input?.left, input?.right],
          sideways: dialog.scrollWidth - dialog.clientWidth,
        };
      });
    }
    const above = await aboveSheet();
    const closed = await sides();
    expect(await colourPastEnd(page)).toBe(pageColour);

    const visible = Math.round(height * 0.55);
    await showVisible(page, { height: visible, offsetTop: height - visible });
    const sheetColour = await sheet.evaluate((dialog) => {
      const panel = dialog.firstElementChild;
      return panel && getComputedStyle(panel).backgroundColor;
    });
    expect(sheetColour).not.toBe(pageColour);
    expect(await colourPastEnd(page)).toBe(isSheetAtKeyboard ? sheetColour : pageColour);
    expect(await aboveSheet()).toEqual(above);
    const besideStrip = isSheetAtKeyboard ? [0, width] : closed.panel;
    expect(await sides()).toEqual({ ...closed, panel: besideStrip });
    expect(await page.evaluate(() => window.scrollY)).toBe(end);

    await showVisible(page, { height });
    expect(await colourPastEnd(page)).toBe(pageColour);
    expect(await sides()).toEqual(closed);

    await showVisible(page, { height: visible });
    await sheet.getByRole("button", { name: copyText("invite.cancel") }).click();
    await expect(sheet).toBeHidden();
    expect(await colourPastEnd(page)).toBe(pageColour);
    expect(await page.evaluate(() => window.scrollY)).toBe(end);
  });
}

test("a sheet in the middle of a wide screen ends where it did, keyboard or not", async ({
  page,
}) => {
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.goto("/albums");
  await page.getByRole("button", { name: copyText("gallery.new_album") }).click();
  const sheet = page.getByRole("dialog", { name: copyText("gallery.start_an_album") });
  await expect(sheet.getByLabel(copyText("start_album.album_name"))).toBeFocused();
  await showVisible(page, { height: 700 });
  const box = await sheet.boundingBox();
  const below = await sheet.evaluate((dialog) => {
    const panel = dialog.firstElementChild;
    return panel && getComputedStyle(panel, "::after").content;
  });
  expect({ height: box?.height, below }).toEqual({ height: 700, below: "none" });
});

test("New album is a real dialog: focus stays inside, a drag out keeps it, Escape and an outside tap close it", async ({
  page,
}) => {
  await page.goto("/albums");
  const opener = page.getByRole("button", { name: copyText("gallery.new_album") });
  await opener.click();
  const sheet = page.getByRole("dialog", { name: copyText("gallery.start_an_album") });
  await expect(sheet.getByLabel(copyText("start_album.album_name"))).toBeFocused();
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press("Tab");
    // Past the last control Chromium may hand focus to its own chrome (body); never to the page behind.
    expect(
      await sheet.evaluate((d) => {
        const at = document.activeElement;
        return at === document.body || d.contains(at);
      }),
    ).toBe(true);
  }

  await sheet.getByLabel(copyText("start_album.album_name")).fill("Ga");
  const field = await sheet.getByLabel(copyText("start_album.album_name")).boundingBox();
  if (field === null) throw new Error("the album name field has no box");
  await page.mouse.move(field.x + 10, field.y + 10);
  await page.mouse.down();
  await page.mouse.move(5, 5);
  await page.mouse.up();
  await expect(sheet).toBeVisible();
  await expect(sheet.getByLabel(copyText("start_album.album_name"))).toHaveValue("Ga");

  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(opener).toBeFocused();

  await opener.click();
  await expect(sheet).toBeVisible();
  const scrim = await sheet.evaluate((d) => getComputedStyle(d, "::backdrop").backgroundColor);
  expect(scrim).toBe("rgba(0, 0, 0, 0.4)");
  await page.mouse.click(5, 5);
  await expect(sheet).toBeHidden();
});

test("reloading an album or its People page shows it again", async ({ page }) => {
  const missing: string[] = [];
  page.on("response", (r) => {
    const url = new URL(r.url());
    if (
      r.status() === 404 &&
      url.origin === "http://127.0.0.1:8090" &&
      /\.(js|css|svg)$/.test(url.pathname)
    ) {
      missing.push(url.pathname);
    }
  });
  await page.goto("/albums");
  await page
    .getByRole("list", { name: copyText("gallery.albums") })
    .getByRole("link")
    .first()
    .click();
  await expect(page).toHaveURL(/\/albums\/[^/]+$/, { timeout: 20_000 });
  const name = page.locator('[data-motion-key="section:album"] h2');
  await expect(name).toBeVisible({ timeout: 20_000 });
  const albumName = (await name.innerText()).trim();

  await page.reload();
  await expect(page.getByRole("heading", { name: albumName })).toBeVisible({ timeout: 20_000 });

  await page.getByRole("link", { name: /People/ }).click();
  await expect(page).toHaveURL(/\/sharing\/[^/]+$/, { timeout: 20_000 });
  await expect(page.getByRole("link", { name: albumName })).toBeVisible({ timeout: 20_000 });

  await page.reload();
  await expect(page.getByRole("link", { name: albumName })).toBeVisible({ timeout: 20_000 });
  expect(missing).toEqual([]);
});

test("Archive from the album page lands on Albums with the album under Archived and Undo", async ({
  page,
}) => {
  await startAlbum(page, { name: "Summer trip" });
  await expect(page.getByRole("heading", { name: "Summer trip" })).toBeVisible({
    timeout: 20_000,
  });

  await pickFromAlbumMenu(page, { item: copyText("album.archive") });

  await expect(page).toHaveURL(/\/albums$/, { timeout: 20_000 });
  await expect(page.getByText(/Archived \(\d+\)/)).toBeVisible();
  await page.getByText(/Archived \(\d+\)/).click();
  await expect(
    page.getByRole("list", { name: copyText("albums.archived_albums") }).getByText("Summer trip"),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: copyText("albums.undo") })).toBeVisible();

  await page.getByRole("button", { name: copyText("albums.undo") }).click();
  await expect(page.getByRole("link", { name: /^Summer trip/ })).toBeVisible();
});

test("Back and the Sharing tab after Archive show live pages, and the Undo toast stays behind", async ({
  page,
}) => {
  await startAlbum(page, { name: "Winter trip" });
  await expect(page.getByRole("heading", { name: "Winter trip" })).toBeVisible({
    timeout: 20_000,
  });

  await pickFromAlbumMenu(page, { item: copyText("album.archive") });
  await expect(page).toHaveURL(/\/albums$/, { timeout: 20_000 });
  await expect(page.getByRole("button", { name: copyText("albums.undo") })).toBeVisible();

  await page.goBack();
  await expect(page, "Back does not reopen the archived album").toHaveURL(/\/albums$/);
  await page
    .getByRole("navigation", { name: copyText("app.main") })
    .first()
    .getByRole("link", { name: copyText("app.sharing") })
    .click();
  await expect(
    page.getByRole("heading", { name: copyText("app.sharing"), exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: copyText("albums.undo") })).toHaveCount(0);

  await page.goto("/albums");
  await page.getByText(/Archived \(\d+\)/).click();
  await page
    .getByRole("button", { name: copyText("albums.restore", { name: "Winter trip" }) })
    .click();
  await expect(albumCard(page, { name: "Winter trip" })).toBeVisible();
});

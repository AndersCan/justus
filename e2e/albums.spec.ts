import { albumCard, openAlbum, openPeople, pickFromAlbumMenu, startAlbum } from "./album-pages.ts";
import { expect, type Locator, type Page, test } from "@playwright/test";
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

interface Covered {
  bottom: number;
}

/** A browser on a computer has no on-screen keyboard. The iPhone app counts it as bottom safe area. */
async function openKeyboard(page: Page, covered: Covered) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: covered });
}

async function bottomOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (box === null) throw new Error("not on screen");
  return box.y + box.height;
}

for (const { where, height, covered } of [
  { where: "a phone", height: 844, covered: 396 },
  { where: "a phone too small for the sheet", height: 600, covered: 380 },
]) {
  test(`on ${where}, New album's field and button come above the on-screen keyboard and its surface goes on behind it`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height });
    await page.goto("/albums");
    await page.getByRole("button", { name: copyText("gallery.new_album") }).click();
    const sheet = page.getByRole("dialog", { name: copyText("gallery.start_an_album") });
    const field = sheet.getByLabel(copyText("start_album.album_name"));
    await expect(field).toBeFocused();
    const create = sheet.getByRole("button", { name: copyText("start_album.create_album") });
    // The sheet comes in from below.
    await sheet.evaluate((dialog) =>
      Promise.all(dialog.getAnimations({ subtree: true }).map((rise) => rise.finished)),
    );
    const closed = await bottomOf(create);
    const tabs = page.locator("[data-tab-bar] a").first();
    const tabsClosed = await bottomOf(tabs);

    await openKeyboard(page, { bottom: covered });
    await expect.poll(() => bottomOf(field)).toBeLessThanOrEqual(height - covered);
    await create.evaluate((button) => button.scrollIntoView({ block: "nearest" }));
    expect(await bottomOf(create)).toBeLessThanOrEqual(height - covered);
    const behind = await sheet.evaluate((dialog, from) => {
      const panel = dialog.firstElementChild;
      if (panel === null) throw new Error("no panel");
      const { left, right } = panel.getBoundingClientRect();
      const points = [from + 2, from + 60, window.innerHeight - 2].flatMap((y) =>
        [left + 2, (left + right) / 2, right - 2].map((x) => document.elementFromPoint(x, y)),
      );
      return points.every((at) => at === panel) ? "sheet" : "page";
    }, height - covered);
    expect(behind).toBe("sheet");
    // It would show beside the sheet.
    expect(await bottomOf(tabs)).toBeGreaterThanOrEqual(tabsClosed - 56);

    await openKeyboard(page, { bottom: 0 });
    await expect.poll(() => bottomOf(create)).toBe(closed);
  });
}

test("a finger cannot scroll the page behind a sheet, and its place is kept", async ({
  browser,
}) => {
  const context = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 844 },
  });
  const page = await context.newPage();
  await page.goto("/albums");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 20_000 });
  await page.addStyleTag({
    content: "main::before { content: ''; display: block; height: 1500px }",
  });
  await page.evaluate(() => window.scrollTo(0, 700));
  const button = page.getByRole("button", { name: copyText("gallery.new_album"), exact: true });
  await button.evaluate((element) => element instanceof HTMLElement && element.click());
  await expect(
    page.getByRole("dialog", { name: copyText("gallery.start_an_album") }),
  ).toBeVisible();
  function state() {
    return page.evaluate(() => ({
      at: window.scrollY,
      overflow: getComputedStyle(document.documentElement).overflow,
    }));
  }
  expect(await state()).toEqual({ at: 700, overflow: "hidden" });
  await page.getByRole("button", { name: copyText("invite.cancel") }).click();
  await expect.poll(state).toEqual({ at: 700, overflow: "visible" });
  await context.close();
});

test("a field low on the page itself comes above the on-screen keyboard", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 600 });
  await page.goto("/settings");
  const name = page.getByRole("textbox").first();
  await expect(name).toBeEnabled({ timeout: 20_000 });
  await name.focus();
  await page.evaluate(() => window.scrollTo(0, 0));
  await openKeyboard(page, { bottom: 300 });
  await expect.poll(() => bottomOf(name)).toBeLessThan(300);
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

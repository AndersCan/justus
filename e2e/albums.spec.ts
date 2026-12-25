import { expect, test } from "@playwright/test";
import { pickPhotos, pngOf, runColour } from "./add-photos.js";
import { copyText } from "./copy.js";
import { closeInviteSheet, openInviteSheet } from "./invite-sheet.ts";

/**
 * Photos is where you look; Sharing is where you manage. An album created in
 * Sharing opens on its People page, See the album opens it in Photos, the All tab keeps showing every photo, and the
 * Albums tab narrows the grid to one album. Ends on the seed album so later
 * specs add photos there.
 */
test("a new album made in Sharing opens its invite page; All shows every photo; Albums narrows to one", async ({
  page,
}) => {
  // Settle on the gallery first, then navigate in-app (one socket for the test).
  await page.goto("/");
  await expect(page.locator("figure img").first()).toBeAttached({ timeout: 20_000 });
  const total = await page.locator("figure img").count();

  await page
    .getByRole("navigation", { name: copyText("app.main") })
    .first()
    .getByRole("link", { name: copyText("app.sharing") })
    .click();
  await expect(
    page.getByRole("heading", { name: copyText("app.sharing"), exact: true }),
  ).toBeVisible();
  const list = page.getByRole("list", { name: copyText("albums.your_albums") });
  await expect(list.getByRole("listitem")).toHaveCount(1, { timeout: 20_000 });
  await expect(list.getByText(copyText("albums.only_you"))).toBeVisible();
  const seedName = (
    await list.locator('a[aria-label^="People in "] span').first().innerText()
  ).trim();

  await page.getByLabel(copyText("albums.album_name")).fill("Trip 2026");
  const fallback = copyText("album.this_album_isn_t_showing");
  await page.evaluate((text) => {
    const w = window as any;
    w.__sawFallback = false;
    new MutationObserver(() => {
      if (document.body.innerText.includes(text)) {
        w.__sawFallback = true;
      }
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  }, fallback);
  await page.getByRole("button", { name: copyText("albums.create_album") }).click();

  await expect(page).toHaveURL(/\/sharing\/[^/]+$/, { timeout: 20_000 });
  await expect(page.getByRole("heading", { name: "Trip 2026", level: 1 })).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByRole("heading", { name: "Trip 2026", level: 1 })).toBeFocused();
  await expect(
    page.getByRole("link", { name: copyText("album.see_photos_in_this_album") }),
  ).toBeVisible();
  expect(await page.evaluate(() => (window as any).__sawFallback)).toBe(false);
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
  await page.getByRole("link", { name: copyText("album.see_photos_in_this_album") }).click();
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
  await page.getByRole("button", { name: copyText("albums.new_album") }).click();
  const sheet = page.getByRole("dialog", { name: copyText("gallery.start_an_album") });
  await sheet.getByLabel(copyText("albums.album_name")).fill("Garden");
  await sheet.getByRole("button", { name: copyText("albums.create_album") }).click();

  await expect(page).toHaveURL(/\/albums\/[^/]+$/, { timeout: 20_000 });
  await expect(page.getByRole("heading", { name: "Garden" })).toBeVisible({ timeout: 20_000 });
});

test("New album is a real dialog: focus stays inside, a drag out keeps it, Escape and an outside tap close it", async ({
  page,
}) => {
  await page.goto("/albums");
  const opener = page.getByRole("button", { name: copyText("albums.new_album") });
  await opener.click();
  const sheet = page.getByRole("dialog", { name: copyText("gallery.start_an_album") });
  await expect(sheet.getByLabel(copyText("albums.album_name"))).toBeFocused();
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

  await sheet.getByLabel(copyText("albums.album_name")).fill("Ga");
  const field = await sheet.getByLabel(copyText("albums.album_name")).boundingBox();
  if (field === null) throw new Error("the album name field has no box");
  await page.mouse.move(field.x + 10, field.y + 10);
  await page.mouse.down();
  await page.mouse.move(5, 5);
  await page.mouse.up();
  await expect(sheet).toBeVisible();
  await expect(sheet.getByLabel(copyText("albums.album_name"))).toHaveValue("Ga");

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
  await expect(page.getByRole("heading", { name: albumName, level: 1 })).toBeVisible({
    timeout: 20_000,
  });

  await page.reload();
  await expect(page.getByRole("heading", { name: albumName, level: 1 })).toBeVisible({
    timeout: 20_000,
  });
  expect(missing).toEqual([]);
});

test("Archive from the album page lands on Sharing with the album under Archived and Undo", async ({
  page,
}) => {
  await page.goto("/albums");
  await page.getByRole("button", { name: copyText("albums.new_album") }).click();
  const sheet = page.getByRole("dialog", { name: copyText("gallery.start_an_album") });
  await sheet.getByLabel(copyText("albums.album_name")).fill("Summer trip");
  await sheet.getByRole("button", { name: copyText("albums.create_album") }).click();
  await expect(page.getByRole("heading", { name: "Summer trip" })).toBeVisible({
    timeout: 20_000,
  });

  await page.getByRole("link", { name: copyText("gallery.invite_members") }).click();
  await page.getByRole("button", { name: copyText("album.more_options") }).click();
  await page.getByRole("menuitem", { name: copyText("album.archive") }).click();

  await expect(page).toHaveURL(/\/sharing$/, { timeout: 20_000 });
  await expect(
    page.getByRole("heading", { name: copyText("app.sharing"), exact: true }),
  ).toBeVisible();
  await expect(page.getByText(/Archived \(\d+\)/)).toBeVisible();
  await page.getByText(/Archived \(\d+\)/).click();
  await expect(
    page.getByRole("list", { name: copyText("albums.archived_albums") }).getByText("Summer trip"),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: copyText("albums.undo") })).toBeVisible();

  await page.getByRole("button", { name: copyText("albums.undo") }).click();
  await expect(
    page.getByRole("link", { name: copyText("albums.invite_members_of", { name: "Summer trip" }) }),
  ).toBeVisible();
});

test("Back and the Sharing tab after Archive show a live Sharing page, and the Undo toast stays behind", async ({
  page,
}) => {
  await page.goto("/albums");
  await page.getByRole("button", { name: copyText("albums.new_album") }).click();
  const sheet = page.getByRole("dialog", { name: copyText("gallery.start_an_album") });
  await sheet.getByLabel(copyText("albums.album_name")).fill("Winter trip");
  await sheet.getByRole("button", { name: copyText("albums.create_album") }).click();
  await expect(page.getByRole("heading", { name: "Winter trip" })).toBeVisible({
    timeout: 20_000,
  });

  await page.getByRole("link", { name: copyText("gallery.invite_members") }).click();
  await page.getByRole("button", { name: copyText("album.more_options") }).click();
  await page.getByRole("menuitem", { name: copyText("album.archive") }).click();
  await expect(page).toHaveURL(/\/sharing$/, { timeout: 20_000 });
  await expect(page.getByRole("button", { name: copyText("albums.undo") })).toBeVisible();

  await page.goBack();
  await expect(page.getByRole("button", { name: copyText("albums.undo") })).toHaveCount(0);
  await page
    .getByRole("navigation", { name: copyText("app.main") })
    .first()
    .getByRole("link", { name: copyText("app.sharing") })
    .click();
  await expect(
    page.getByRole("heading", { name: copyText("app.sharing"), exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: copyText("albums.undo") })).toHaveCount(0);

  await page.getByText(/Archived \(\d+\)/).click();
  await page
    .getByRole("button", { name: copyText("albums.restore", { name: "Winter trip" }) })
    .click();
  await expect(
    page.getByRole("link", { name: copyText("albums.invite_members_of", { name: "Winter trip" }) }),
  ).toBeVisible();
});

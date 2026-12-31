import { openPeople, pickViewerItem, viewerItem } from "./album-pages.ts";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { openAlbum, pickPhotos, pngOf, runColour } from "./add-photos.js";
import { copyText } from "./copy.js";
import { openInviteSheet } from "./invite-sheet.ts";
import { pattern } from "./p2p/steps.ts";

// Fixed words from catalogue entries with a placeholder, read by id so the specs follow the copy.
const worksUntil = (
  copyText("invite.works_until", { end: "\u0000" }).split("\u0000")[0] ?? ""
).trim();

const INBOX = resolve(".dev-e2e/inbox");

/** All rendered photos must actually decode: complete + naturalWidth > 0.
 * This is the check that catches corrupt seed/import data (a 200 with a
 * JPEG header but undecodable pixels otherwise sails through every HTTP
 * assertion). Images are lazy-loaded and decode asynchronously, so poll until
 * every one is decodable instead of asserting a single snapshot. */
async function expectAllImagesDecodable(page: import("@playwright/test").Page) {
  const images = page.locator("figure img");
  await expect(images.first()).toBeAttached({ timeout: 20_000 });
  await expect.poll(() => images.count(), { timeout: 20_000 }).toBeGreaterThan(0);
  await expect
    .poll(
      async () => {
        // Images are lazy-loaded: scroll every one into view so below-fold
        // photos start decoding, then report the still-undecodable ones.
        await images.evaluateAll((els) =>
          els.forEach((el) => (el as Element).scrollIntoView({ block: "nearest" })),
        );
        return images.evaluateAll((els) =>
          els
            .map((el) => ({
              src: (el as HTMLImageElement).src,
              complete: (el as HTMLImageElement).complete,
              naturalWidth: (el as HTMLImageElement).naturalWidth,
            }))
            .filter((i) => !i.complete || i.naturalWidth === 0),
        );
      },
      { timeout: 20_000 },
    )
    .toEqual([]);
}

test("gallery loads seeded photos, all decodable, no console errors", async ({ page }) => {
  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });

  await page.goto("/");

  // The seed writes at least 3 real photos (a previous test may have added
  // more via the inbox). Render once the gallery is ready.
  await expect(page.locator("figure img").first()).toBeAttached({ timeout: 20_000 });
  await expect
    .poll(async () => page.locator("figure img").count(), { timeout: 20_000 })
    .toBeGreaterThanOrEqual(3);
  await expectAllImagesDecodable(page);

  // The gallery must not be stuck in loading (the actor-wedge failure mode).
  await expect(page.getByText(copyText("album.loading"))).toHaveCount(0, { timeout: 20_000 });
  await expect(page.getByText(copyText("gallery.no_photos_yet"))).toHaveCount(0);

  expect(consoleErrors, `console errors:\n${consoleErrors.join("\n")}`).toEqual([]);
});

test("dropping a file into the dev inbox adds it to the gallery live", async ({ page }) => {
  // The file goes into the album that was open last, and an album of originals takes none from this folder.
  await openAlbum(page);
  await page.goto("/");
  await expect(page.locator("figure img").first()).toBeAttached({ timeout: 20_000 });
  const before = await page.locator("figure img").count();

  mkdirSync(INBOX, { recursive: true });
  // A picture of its own: another spec adds the shared fixture to this album, and expects it to be new.
  writeFileSync(resolve(INBOX, `e2e-${Date.now()}.png`), pngOf(...runColour(98)));

  // The worklet's inbox watcher imports it and pushes photos.changed — the
  // gallery must grow by one without any user action.
  await expect
    .poll(async () => page.locator("figure img").count(), { timeout: 20_000 })
    .toBe(before + 1);
  await expectAllImagesDecodable(page);
});

test("picking a photo in the browser uploads it to the worklet route and adds it live", async ({
  page,
}) => {
  await openAlbum(page);
  const before = await page.locator("figure img").count();

  // The gallery's Pick button is a hidden file input; setting files exercises
  // the browser → worklet `POST /photos` route → store.add → push path with a
  // real chosen file (same-origin, exactly like the WebView on device).
  // Distinct bytes from the inbox test above: since #20's sha256 ingest
  // dedupe, identical content no longer grows the gallery twice.
  await pickPhotos(page, {
    name: `picked-${Date.now()}.png`,
    mimeType: "image/png",
    buffer: Buffer.from(TINY_PNG_B, "base64"),
  });

  await expect
    .poll(async () => page.locator("figure img").count(), { timeout: 20_000 })
    .toBe(before + 1);
  await expectAllImagesDecodable(page);
});

/** A real, decodable 1x1 PNG (distinct from the ones used by the inbox and
 * seed paths, so dedupe tests can isolate their own content). */
const TINY_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

/** A distinct 1x1 PNG (red pixel) used by the picker test so it does not collide
 * with TINY_PNG, which the dedupe test relies on being novel within a run. */
const TINY_PNG_B =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC";

test("adding identical bytes twice is deduped to one entry (#20)", async ({ page }) => {
  await openAlbum(page);
  const before = await page.locator("figure img").count();

  const uploadOnce = () =>
    Promise.all([
      page.waitForResponse((r) => r.url().includes("/photos") && r.request().method() === "POST"),
      pickPhotos(page, {
        name: "dedupe-probe.png",
        mimeType: "image/png",
        buffer: Buffer.from(TINY_PNG, "base64"),
      }),
    ]);

  const [res1] = await uploadOnce();
  const firstId = ((await res1.json()) as { id?: string }).id;
  expect(firstId).toBeTruthy();

  // Same bytes again: the ingest boundary must recognize the content and
  // return the SAME entry instead of creating a second one.
  const [res2] = await uploadOnce();
  const secondId = ((await res2.json()) as { id?: string }).id;
  expect(secondId).toBe(firstId);

  // And the derived gallery must not have grown.
  await page.waitForTimeout(1_000);
  expect(await page.locator("figure img").count()).toBe(before + 1);
});

test("settings has profile and appearance, and no album tools", async ({ page }) => {
  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: copyText("settings.profile") })).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByRole("heading", { name: copyText("settings.appearance") })).toBeVisible();
  await expect(page.getByRole("radio", { name: copyText("theme_toggle.dark") })).toBeVisible();
  await expect(page.getByRole("link", { name: /Your albums/ })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Active album" })).toHaveCount(0);
});

test("the Compact grid setting shrinks the photo tiles", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const nav = page.getByRole("navigation", { name: copyText("app.main") }).last();
  // Navigate in-app (no reload), the way a user switches tabs.
  async function tileWidth() {
    await nav.getByRole("link", { name: copyText("app.photos") }).click();
    const views = page.getByRole("navigation", { name: copyText("gallery.show_photos") });
    await views.getByRole("link", { name: copyText("gallery.all"), exact: true }).click();
    const tile = page.locator("figure").first();
    await expect(tile).toBeVisible({ timeout: 20_000 });
    return (await tile.boundingBox())!.width;
  }
  async function pick(label: string) {
    await nav.getByRole("link", { name: copyText("app.settings") }).click();
    await page.getByRole("radio", { name: label }).click();
    await expect(page.getByRole("radio", { name: label })).toHaveAttribute("aria-checked", "true");
  }

  await page.goto("/");
  await pick(copyText("theme_toggle.comfortable"));
  const comfortable = await tileWidth();
  await pick(copyText("theme_toggle.compact"));
  const compact = await tileWidth();
  expect(compact).toBeLessThan(comfortable * 0.8);
});

test("an album page offers the invite at once and keeps the QR behind a tap", async ({ page }) => {
  await page.goto("/albums");
  await page.locator("[data-album-card]").first().click();
  await openPeople(page);
  await expect(
    page.getByRole("heading", { name: copyText("album.members"), exact: true }),
  ).toBeVisible({
    timeout: 20_000,
  });
  await openInviteSheet(page);
  await expect(
    page.getByRole("button", {
      name: new RegExp(
        `^(${[copyText("invite.send_invite_link"), copyText("invite.copy_invite_link")].join("|")})$`,
      ),
    }),
  ).toBeVisible();
  await expect(page.locator('[data-invite-top="nothingSent"]')).toBeVisible();
  await page.getByRole("button", { name: copyText("invite.change_what") }).click();
  const timePart = page.locator('[data-invite-part="time"]');
  await expect(timePart.getByRole("radio", { checked: true })).toHaveText(
    copyText("invite_link.1_day"),
  );
  await timePart.getByRole("button", { name: /^close$/i }).click();
  await expect(page.locator('[data-invite-part="link"]')).toBeVisible();
  await expect(page.locator('[data-invite-part="qr"]')).toHaveCount(0);
  await page
    .getByRole("button", {
      name: new RegExp(
        `^(${[copyText("invite.send_invite_link"), copyText("invite.copy_invite_link")].join("|")})$`,
      ),
    })
    .click();
  await expect(page.getByText(worksUntil).first()).toBeVisible();
  await page.getByRole("button", { name: copyText("invite.show_qr_code") }).click();
  await expect(page.locator('[data-invite-part="qr"]')).toBeVisible();
});

async function openInvitePanel(page: Page) {
  await page.goto("/albums");
  await page.locator("[data-album-card]").first().click();
  await openPeople(page);
  await expect(
    page.getByRole("heading", { name: copyText("album.members"), exact: true }),
  ).toBeVisible({
    timeout: 20_000,
  });
  await openInviteSheet(page);
}

test("the owner can turn off the links they sent", async ({ page }) => {
  await openInvitePanel(page);
  await page
    .getByRole("button", {
      name: new RegExp(
        `^(${[copyText("invite.send_invite_link"), copyText("invite.copy_invite_link")].join("|")})$`,
      ),
    })
    .click();
  await expect(page.getByText(worksUntil).first()).toBeVisible();
  const linkRow = page.locator("[data-link-row]");
  await linkRow
    .getByRole("button", { name: pattern("invite.end_the_link_that_works_until") })
    .click();
  const dialog = page.locator("wa-dialog[open]");
  await expect(
    dialog.getByRole("heading", { name: copyText("invite.end_this_link_title") }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: copyText("invite.turn_off"), exact: true }).click();
  const turnedOff = page.locator('[data-invite-top="turnedOff"]');
  await expect(turnedOff).toBeVisible();
  await expect(linkRow).toHaveCount(0);
  await page
    .getByRole("button", {
      name: new RegExp(
        `^(${[copyText("invite.send_invite_link"), copyText("invite.copy_invite_link")].join("|")})$`,
      ),
    })
    .click({ timeout: 20_000 });
  await expect(page.getByText(worksUntil).first()).toBeVisible();
  await expect(turnedOff).toHaveCount(0);
  await expect(linkRow).toHaveCount(1);
  await expect(
    linkRow.getByRole("button", { name: pattern("invite.end_the_link_that_works_until") }),
  ).toBeVisible();
});

test("keeping the links leaves the invite panel as it was", async ({ page }) => {
  await openInvitePanel(page);
  await page
    .getByRole("button", {
      name: new RegExp(
        `^(${[copyText("invite.send_invite_link"), copyText("invite.copy_invite_link")].join("|")})$`,
      ),
    })
    .click();
  await expect(page.getByText(worksUntil).first()).toBeVisible();
  await page
    .locator("[data-link-row]")
    .getByRole("button", { name: pattern("invite.end_the_link_that_works_until") })
    .click();
  const dialog = page.locator("wa-dialog[open]");
  await expect(
    dialog.getByRole("heading", { name: copyText("invite.end_this_link_title") }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: copyText("invite.cancel") }).click();
  await expect(
    page.getByRole("heading", { name: copyText("invite.end_this_link_title") }),
  ).toHaveCount(0);
  await expect(page.locator("[data-link-row]")).toHaveCount(1);
  await expect(page.locator('[data-invite-top="live"]')).toBeVisible();
  await expect(page.getByText(worksUntil).first()).toBeVisible();
});

test("a photo's Delete sits in its More menu and asks first", async ({ page }) => {
  await page.goto("/");
  const first = page.locator("figure").first();
  await expect(first).toBeAttached({ timeout: 20_000 });
  const tileCount = await page.locator("figure").count();
  await expect(page.locator('button[aria-label^="Delete"]')).toHaveCount(0);

  await first.click();
  const close = page.getByRole("button", { name: copyText("add_friend_sheet.close") });
  const more = page.getByRole("button", { name: copyText("lightbox.more_options") });
  await expect(close).toBeVisible({ timeout: 5_000 });
  await expect(more).toBeVisible();
  // The bar holds no Delete or Details button: both are items of the More menu.
  await expect(
    page.getByRole("button", { name: copyText("lightbox.delete_2"), exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: copyText("lightbox.details"), exact: true }),
  ).toHaveCount(0);

  // Escape closes only the menu.
  await more.click();
  const menuItem = page.getByRole("menuitem", { name: copyText("copy_photos.one_photo") });
  await expect(menuItem).toBeVisible();
  await expect(viewerItem(page, { id: "lightbox.delete_2" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menuItem).toBeHidden();
  await expect(close).toBeVisible();

  // Delete asks first; Keep leaves the photo alone.
  await pickViewerItem(page, { id: "lightbox.delete_2" });
  const dialog = page.getByRole("dialog", { name: /^Delete “.+”\?$/ });
  await expect(dialog).toBeVisible({ timeout: 5_000 });
  const keep = page.getByRole("button", { name: copyText("confirm.keep") });
  await expect(keep).toBeFocused();
  await keep.click();
  await expect(dialog).toHaveCount(0, { timeout: 5_000 });
  await expect(close).toBeVisible();
  await expect(page.locator("figure")).toHaveCount(tileCount);

  // Escape closes the photo view.
  await page.keyboard.press("Escape");
  await expect(close).toHaveCount(0, { timeout: 5_000 });
});

test.describe("holders", () => {
  test.use({ viewport: { width: 320, height: 568 } });
  test("holders: a photo's sheet says only you have it, and its sheet closes before the photo", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.locator("figure").first()).toBeAttached({ timeout: 20_000 });
    await page.locator("figure").first().click();
    await pickViewerItem(page, { id: "lightbox.details" });
    const sheet = page.getByRole("dialog", { name: copyText("lightbox.details") });
    await expect(sheet).toBeVisible();
    await expect(sheet.locator(".justus-holders-text")).toContainText(
      copyText("holders.only_on_your_phone"),
      { timeout: 20_000 },
    );
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: copyText("add_friend_sheet.close") }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(
      page.getByRole("button", { name: copyText("add_friend_sheet.close") }),
    ).toHaveCount(0, { timeout: 5_000 });
  });
});

test.describe("screen reader", () => {
  test.use({ viewport: { width: 320, height: 568 } });
  test("an open photo is a dialog named after it, the page behind leaves the tree, and closing returns to its tile", async ({
    page,
  }) => {
    await page.goto("/");
    const tile = page.locator("figure").first();
    await expect(tile).toBeAttached({ timeout: 20_000 });
    const tileName = await tile.getAttribute("aria-label");
    await tile.click();
    const viewer = page.locator("[data-lightbox]");
    const alt = (await viewer.locator("img[alt]:not([alt=''])").first().getAttribute("alt")) ?? "";
    expect(alt).not.toBe("");
    await expect(page.getByRole("dialog", { name: alt, exact: true })).toBeVisible();
    await expect(
      page.getByRole("button", { name: copyText("add_friend_sheet.close") }),
    ).toBeFocused();
    await expect(page.locator("[data-app-shell]")).toHaveAttribute("inert", "");
    await expect(page.locator("[data-announce]")).toHaveCount(1);
    await expect(page.locator("[data-app-shell] [data-announce]")).toHaveCount(0);

    const cdp = await page.context().newCDPSession(page);
    const { nodes } = await cdp.send("Accessibility.getFullAXTree");
    const named = (role: string | undefined, name: string) =>
      nodes.some(
        (n) =>
          !n.ignored && (role === undefined || n.role?.value === role) && n.name?.value === name,
      );
    expect(named("dialog", alt)).toBe(true);
    if (tileName) expect(named(undefined, tileName)).toBe(false);
    expect(named(undefined, copyText("app.photos"))).toBe(false);

    for (let i = 0; i < 6; i++) {
      await page.keyboard.press("Tab");
      expect(
        await page.evaluate(() => document.activeElement?.closest("[inert]") ?? null),
      ).toBeNull();
    }

    await page.getByRole("button", { name: copyText("add_friend_sheet.close") }).focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("dialog", { name: alt, exact: true })).toHaveCount(0);
    const lastAlt = await viewer.locator("img[alt]:not([alt=''])").first().getAttribute("alt");
    await expect(
      page.getByRole("button", { name: copyText("add_friend_sheet.close") }),
    ).toBeFocused();

    await page.keyboard.press("Escape");
    await expect(viewer).toHaveCount(0, { timeout: 5_000 });
    await expect
      .poll(() =>
        page.evaluate(
          () => document.activeElement?.closest("[data-photo-tile]")?.querySelector("img")?.alt,
        ),
      )
      .toBe(lastAlt);
  });
});

test.describe("photo alone", () => {
  test.use({ viewport: { width: 320, height: 568 } });
  test("a tap on the photo hides the controls and a second brings them back", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("figure").first()).toBeAttached({ timeout: 20_000 });
    await page.locator("figure").first().click();
    const viewer = page.locator("[data-controls]");
    await expect(viewer).toHaveAttribute("data-controls", "shown", { timeout: 20_000 });
    await expect(page.locator("html[data-vt-photo]")).toHaveCount(0);
    const image = await page.locator("[data-open-photo]").boundingBox();
    expect(image).toMatchObject({ x: 0, y: 0, width: 320, height: 568 });

    await page.mouse.click(160, 250);
    await expect(viewer).toHaveAttribute("data-controls", "hidden");
    await expect(
      page.getByRole("button", { name: copyText("add_friend_sheet.close") }),
    ).toBeHidden();
    await page.mouse.click(160, 250);
    await expect(viewer).toHaveAttribute("data-controls", "shown");

    await page.getByRole("button", { name: copyText("lightbox.more_options") }).click();
    await expect(
      page.getByRole("menuitem", { name: copyText("copy_photos.one_photo") }),
    ).toBeVisible();
    await page.mouse.click(160, 250);
    await expect(
      page.getByRole("menuitem", { name: copyText("copy_photos.one_photo") }),
    ).toBeHidden();
    await expect(viewer).toHaveAttribute("data-controls", "shown");

    await page.keyboard.press("Escape");
    await expect(
      page.getByRole("button", { name: copyText("add_friend_sheet.close") }),
    ).toHaveCount(0, { timeout: 5_000 });
  });
});

test.describe("photo pinch zoom", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  test.skip(({ browserName }) => browserName !== "chromium", "touch pinch needs CDP");
  test("a pinch zooms the photo, a drag pans it without turning the page, Escape resets the zoom", async ({
    page,
  }) => {
    await page.goto("/");
    const tile = page.locator("figure").first();
    await expect(tile).toBeAttached({ timeout: 20_000 });
    await tile.click();
    const viewer = page.getByRole("dialog");
    const photoImage = viewer.getByRole("img").first();
    const moreButton = page.getByRole("button", { name: copyText("lightbox.more_options") });
    await expect(moreButton).toBeVisible({ timeout: 20_000 });
    const src = await photoImage.getAttribute("src");
    const box = await photoImage.boundingBox();
    if (!box) throw new Error("the open photo has no box");
    const centreX = box.x + box.width / 2;
    const centreY = box.y + box.height / 2;
    function visualScale() {
      return page.evaluate(() => window.visualViewport?.scale ?? 0);
    }

    // A tall page behind the viewer, so a pan that leaks through would scroll it.
    await page.addStyleTag({ content: "body { min-height: 3000px; }" });
    const cdp = await page.context().newCDPSession(page);
    interface TouchOptions {
      type: "touchStart" | "touchMove" | "touchEnd";
      touchPoints: { x: number; y: number; id: number }[];
    }
    async function touch(options: TouchOptions) {
      await cdp.send("Input.dispatchTouchEvent", options);
    }
    function fingers(spread: number): TouchOptions["touchPoints"] {
      return [
        { x: centreX - spread, y: centreY, id: 0 },
        { x: centreX + spread, y: centreY, id: 1 },
      ];
    }
    interface DragOptions {
      x: number;
      y: number;
    }
    async function drag(options: DragOptions) {
      await touch({ type: "touchStart", touchPoints: [{ x: centreX, y: centreY, id: 0 }] });
      for (let part = 0.1; part <= 1; part += 0.1) {
        const x = centreX + options.x * part;
        const y = centreY + options.y * part;
        await touch({ type: "touchMove", touchPoints: [{ x, y, id: 0 }] });
      }
      await touch({ type: "touchEnd", touchPoints: [] });
    }

    // While the photo opens, the view transition takes the touches instead of the viewer.
    await expect
      .poll(() =>
        page.evaluate(
          (point) =>
            document.elementFromPoint(point.x, point.y)?.closest('[data-part="photo"]') !== null,
          { x: centreX, y: centreY },
        ),
      )
      .toBe(true);
    await touch({ type: "touchStart", touchPoints: fingers(40) });
    for (let spread = 45; spread <= 100; spread += 5) {
      await touch({ type: "touchMove", touchPoints: fingers(spread) });
    }
    await touch({ type: "touchEnd", touchPoints: [] });
    await expect.poll(visualScale, { timeout: 10_000 }).toBeGreaterThan(1.5);
    await expect(viewer).toBeVisible();
    await expect(moreButton).toBeVisible();

    const leftBefore = await page.evaluate(() => window.visualViewport?.offsetLeft ?? 0);
    await drag({ x: -120, y: 0 });
    await expect
      .poll(() => page.evaluate(() => window.visualViewport?.offsetLeft ?? 0))
      .toBeGreaterThan(leftBefore + 10);
    const topBefore = await page.evaluate(() => window.visualViewport?.offsetTop ?? 0);
    for (let pull = 0; pull < 5; pull += 1) {
      await drag({ x: 0, y: -300 });
    }
    await expect(viewer).toBeVisible();
    await expect(photoImage).toHaveAttribute("src", src ?? "");
    const topAfter = await page.evaluate(() => window.visualViewport?.offsetTop ?? 0);
    expect(topAfter).toBeGreaterThan(topBefore + 10);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);

    await page.keyboard.press("Escape");
    await expect.poll(visualScale, { timeout: 10_000 }).toBeLessThan(1.02);
  });
});

test.describe("dark", () => {
  test.use({ colorScheme: "dark" });
  test("the delete dialog follows the dark surface", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("figure").first()).toBeAttached({ timeout: 20_000 });
    await page.locator("figure").first().click();
    await pickViewerItem(page, { id: "lightbox.delete_2" });
    const dialog = page.locator("dialog[open]");
    await expect(dialog).toBeVisible({ timeout: 5_000 });
    const bg = await dialog
      .locator("xpath=ancestor-or-self::*[1]")
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(bg).toBe("rgb(15, 23, 42)");
  });
});

interface HoldCallsOptions {
  /** The call to hold, as "photos.list". */
  name: string;
}

/** Holds back each call of that name until the returned function is called. */
async function holdCalls(page: Page, options: HoldCallsOptions) {
  let release = () => {};
  const released = new Promise<void>((done) => (release = done));
  await page.routeWebSocket(/.*/, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((message) => {
      const text = typeof message === "string" ? message : message.toString("latin1");
      if (text.includes(options.name)) void released.then(() => server.send(message));
      else server.send(message);
    });
    server.onMessage((message) => ws.send(message));
  });
  return () => release();
}

test("Albums shows loading tiles, not New album, until the album list arrives", async ({
  page,
}) => {
  const release = await holdCalls(page, { name: "photos.folders" });
  await page.goto("/albums");
  const tiles = page.locator("[data-loading-tiles]");
  await expect(tiles).toHaveCount(1);
  await expect(page.getByText(copyText("gallery.no_photos_yet"))).toHaveCount(0);
  await expect(page.getByRole("button", { name: copyText("gallery.start_an_album") })).toHaveCount(
    0,
  );
  release();
  await expect(page.locator("[data-album-card]").first()).toBeVisible();
  await expect(tiles).toHaveCount(0);
});

function topOf(target: Locator) {
  return target.evaluate((el) => el.getBoundingClientRect().top);
}

const loadingPages = [
  {
    name: copyText("gallery.albums"),
    path: "/albums",
    held: "photos.folders",
    shown: "[data-album-card]",
  },
  { name: copyText("app.photos"), path: "/", held: "photos.list", shown: "figure" },
];

for (const { name, path, held, shown } of loadingPages) {
  test(`${name}: what comes stands where the loading tiles stood`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const release = await holdCalls(page, { name: held });
    await page.goto(path);
    const tiles = page.locator("[data-loading-tiles]");
    const first = page.locator(shown).first();
    await expect(tiles).toBeVisible();
    // The other answers are in: nothing but the held one can move the page.
    await page.waitForLoadState("networkidle");
    const tilesTop = await topOf(tiles);
    release();
    await expect(first).toBeVisible();
    await expect.poll(() => topOf(first)).toBe(tilesTop);
  });
}

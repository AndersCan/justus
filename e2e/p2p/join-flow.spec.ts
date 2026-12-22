/**
 * Two real bare instances (own storage, own worklet, one local DHT), driven
 * through the real UI end to end: A creates an album and adds a photo, B joins
 * with the invite and sees no photo until A accepts (never, when A declines).
 *
 *   pnpm test:e2e-p2p
 *
 * Set JUSTUS_HUB_DHT_PORT / JUSTUS_HUB_BASE_PORT when the defaults are taken.
 */
import { copyText } from "../copy.js";
import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, test } from "../hub/fixtures.ts";
import { pngOf, runColour } from "../add-photos.js";

declare global {
  interface Window {
    __sawViewer?: boolean;
    __nobodyAt?: number;
    __toasts?: string[];
  }
}

type Catalogue = Record<string, { text: string }>;

function isCatalogue(value: unknown): value is Catalogue {
  if (typeof value !== "object" || value === null) return false;
  const entries: unknown[] = Object.values(value);
  return entries.every(
    (entry) =>
      typeof entry === "object" &&
      entry !== null &&
      "text" in entry &&
      typeof entry.text === "string",
  );
}

interface MustOptions {
  what: string;
}

function must<T>(value: T | undefined, options: MustOptions): T {
  if (value === undefined) throw new Error(`no ${options.what}`);
  return value;
}

interface WordParams {
  [name: string]: string | number;
}

const parsedCatalogue: unknown = JSON.parse(
  readFileSync(new URL("../../apps/web/src/copy/en.json", import.meta.url), "utf8"),
);
if (!isCatalogue(parsedCatalogue)) throw new Error("apps/web/src/copy/en.json has no text entries");
const catalogue: Catalogue = parsedCatalogue;
function words(id: string, params: WordParams = {}): string {
  return catalogue[id].text.replace(/\{(\w+)\}/g, (whole: string, k: string) =>
    String(params[k] ?? whole),
  );
}
const connectedDot = () => `[role="img"][aria-label="${words("people.connected")}"]`;
// The text of an id as a pattern, a name or number standing for each placeholder.
function pattern(id: string): RegExp {
  return new RegExp(
    catalogue[id].text
      .split(/\{\w+\}/)
      .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join(".+"),
  );
}

// A removed phone hears nobody: its line and sheet name only its own copy.
async function expectOwnCopyOnly(page: Page) {
  const row = page.locator("[data-holders-row]");
  await expect(row).toHaveAccessibleName(
    words("photo_holders.show_who_has_this_photo", {
      text: words("holders.on_your_phone_removed"),
    }),
    { timeout: 60_000 },
  );
  await row.click();
  const sheet = page.getByRole("dialog", { name: words("photo_holders.who_has_this_photo") });
  await expect(sheet.locator("li")).toHaveCount(1);
  await expect(sheet.locator("li")).toContainText(words("photo_holders.you"));
  await expect(sheet.locator('[data-copy-id="photo_holders.no_longer_in_this_album"]')).toHaveCount(
    0,
  );
  await sheet.locator('[data-copy-id="photo_holders.close"]').click();
  await expect(sheet).toHaveCount(0);
}

const ALBUM = "Hub trip";
const FRIEND_ALBUM = "Friends trip";
const PHOTO = "hub-join.png";
const RELOAD_ALBUM = "Reload trip";
const RELOAD_PHOTO = "hub-reload.png";
const REASK_ALBUM = "Second try";
const REASK_PHOTO = "hub-reask.png";
const TWICE_ALBUM = "Twice trip";
const LINE_ALBUM = "Line trip";
const LINE_PHOTO = "hub-line.png";

/**
 * The local DHT needs 5 nodes (apps/backend/scripts/local-dht.ts): on 3, an idle
 * album creator cannot NAT-sample enough nodes, aborts the joiner's holepunch,
 * and the joiner times out. On failure the fixture attaches each instance's
 * /__state and /__logs.
 */
async function skipIntro(pages: Page[]) {
  for (const page of pages) {
    await page.addInitScript(() => {
      localStorage.setItem("justus:welcome-seen", "1");
      localStorage.setItem("justus:terms-accepted", "1");
    });
  }
}

interface CreateAlbumOptions {
  name: string;
  file: string;
  colour: number;
}

interface AskToJoinOptions {
  link: string;
  _album: string;
}

async function createAlbum(a: Page, options: CreateAlbumOptions) {
  await a.goto("/sharing");
  await a.getByLabel(copyText("albums.album_name")).fill(options.name);
  await a.getByRole("button", { name: copyText("albums.create_album") }).click();
  await expect(a).toHaveURL(/\/sharing\/[^/]+$/, { timeout: 20_000 });
  await a.getByRole("link", { name: copyText("album.see_photos_in_this_album") }).click();
  await expect(a).toHaveURL(/\/albums\/[^/]+$/, { timeout: 20_000 });
  await a.setInputFiles("input[type=file]", {
    name: options.file,
    mimeType: "image/png",
    buffer: pngOf(...runColour(options.colour)),
  });
  await expect(
    a
      .getByRole("button", { name: copyText("gallery.view", { name: options.file }) })
      .locator("img"),
  ).toBeAttached({
    timeout: 20_000,
  });
}

async function copyInviteLink(a: Page): Promise<string> {
  await a.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await a
    .getByRole("link", { name: /Invite & members/ })
    .first()
    .click();
  await a.evaluate(() => navigator.clipboard.writeText(""));
  await a
    .getByRole("button", {
      name: new RegExp(
        `^(${[copyText("invite.copy_invite_link"), copyText("invite.copy_link"), copyText("invite.make_a_new_link")].join("|")})$`,
      ),
    })
    .click();
  await expect
    .poll(() => a.evaluate(() => navigator.clipboard.readText()))
    .toMatch(/^https:\/\/anderscan\.github\.io\/justus\/join\/#i=/);
  const link = await a.evaluate(() => navigator.clipboard.readText());
  expect(link).toMatch(/^https:\/\/anderscan\.github\.io\/justus\/join\/#i=/);
  expect(link).toMatch(/[#&]e=\d+/);
  return link;
}

async function askToJoin(b: Page, options: AskToJoinOptions) {
  await b.goto("/join");
  await b.getByLabel(copyText("albums.invite_link")).fill(options.link);
  await b.getByRole("button", { name: copyText("albums.ask_to_join"), exact: true }).click();
  await expect(
    b.getByRole("dialog", { name: pattern("invite.waiting_for_to_let_you_in") }),
  ).toBeVisible({ timeout: 20_000 });
  await expect(b.locator("img")).toHaveCount(0);
}

test("B asks to join A's album by link, A accepts, B sees the photo", async ({ instancePages }) => {
  test.setTimeout(150_000);
  const [a, b] = instancePages;
  await skipIntro([a, b]);
  await b.addInitScript(() => {
    const win = window;
    win.__sawViewer = false;
    new MutationObserver(() => {
      if (document.body?.textContent?.includes("decides who can add photos and videos")) {
        win.__sawViewer = true;
      }
    }).observe(document, { childList: true, subtree: true, characterData: true });
  });
  await b.addInitScript(() => {
    const win = window;
    win.__nobodyAt = undefined;
    new MutationObserver(() => {
      if (
        win.__nobodyAt === undefined &&
        document.body?.textContent?.includes(copyText("gallery.nobody_connected_right_now"))
      ) {
        win.__nobodyAt = Date.now();
      }
    }).observe(document, { childList: true, subtree: true, characterData: true });
  });
  await createAlbum(a, { name: ALBUM, file: PHOTO, colour: 11 });
  const link = await copyInviteLink(a);
  await a.getByRole("link", { name: copyText("app.photos"), exact: true }).click();
  await askToJoin(b, { link, _album: ALBUM });
  const asked = a.locator(".justus-toast", {
    hasText: copyText("album.wants_to_join", { folderName: ALBUM }),
  });
  await expect(asked).toBeVisible({ timeout: 60_000 });
  await asked.getByRole("button", { name: copyText("ask_toast.review") }).click();
  await expect(a).toHaveURL(/\/sharing\/[^/]+$/);
  await expect(asked).toHaveCount(0);
  const codeSpan = b
    .getByRole("dialog", { name: pattern("invite.waiting_for_to_let_you_in") })
    .getByText(/^[a-z]+ [a-z]+ [a-z]+$/);
  await expect(codeSpan).toBeVisible({ timeout: 20_000 });
  const code = must((await codeSpan.textContent()) ?? undefined, { what: "invite code text" });

  const askRow = a.locator("li", {
    hasText: copyText("album.wants_to_join", { folderName: ALBUM }),
  });
  await expect(askRow).toBeVisible({ timeout: 60_000 });
  await expect(askRow).toContainText(`${words("album.check_code")} ${code}`);
  const oneDay = words("link_kind.1_day");
  await expect(askRow.locator('[data-copy-id="album.asked_with_link"]')).toContainText(oneDay);
  await a
    .getByRole("button", { name: copyText("album.accept_as_collaborator"), exact: true })
    .click();

  await expect(b).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });
  const openedAt = Date.now();
  const bImg = b
    .getByRole("button", { name: copyText("gallery.view", { name: PHOTO }) })
    .locator("img");
  await expect(bImg).toBeAttached({ timeout: 60_000 });
  await expect
    .poll(() => bImg.evaluate((i: HTMLImageElement) => i.naturalWidth), { timeout: 60_000 })
    .toBeGreaterThan(0);

  await expect(b.getByText(copyText("invite.you_can_look_but_not"))).toHaveCount(0, {
    timeout: 60_000,
  });
  await expect(
    b.getByRole("button", {
      name: copyText("friend_sheet.add_to_album_label", { name: "photos", albumName: ALBUM }),
    }),
  ).toBeVisible({
    timeout: 60_000,
  });
  expect(await b.evaluate(() => window.__sawViewer)).toBe(false);
  // With Admin unreachable the album says "Connecting to …" for 15 s; "Nobody" may only follow that wait.
  // Read the probe only after the wait has passed, or an early "Nobody" would not have shown yet.
  await b.waitForTimeout(Math.max(0, openedAt + 17_000 - Date.now()));
  const nobodyAt = await b.evaluate(() => window.__nobodyAt);
  expect(nobodyAt === undefined || nobodyAt - openedAt >= 13_000).toBe(true);
  await expect(b.getByText(copyText("gallery.connected_now", { connected: 1 }))).toBeVisible({
    timeout: 30_000,
  });
});

test("A sees B's request on the album page, the line opens the card, Accept lets B in", async ({
  instancePages,
}) => {
  test.setTimeout(150_000);
  const [a, b] = instancePages;
  await skipIntro([a, b]);
  await createAlbum(a, { name: LINE_ALBUM, file: LINE_PHOTO, colour: 61 });
  const albumUrl = a.url();
  const link = await copyInviteLink(a);
  await a.goto(albumUrl);
  await expect(a.locator("[data-request-line]")).toHaveCount(0);
  await askToJoin(b, { link, _album: LINE_ALBUM });
  const line = a.locator("[data-request-line]");
  await expect(line).toContainText(copyText("gallery.name_wants_to_join", { name: "" }).trim(), {
    timeout: 60_000,
  });
  await line.getByRole("link", { name: /wants to join$/ }).click();
  await expect(a).toHaveURL(/\/sharing\/[^/]+$/);
  await expect(
    a.getByRole("button", { name: copyText("album.accept_as_viewer"), exact: true }),
  ).toBeVisible();
  await a.getByRole("button", { name: copyText("album.accept_as_viewer"), exact: true }).click();
  await expect(
    b.getByRole("button", { name: copyText("gallery.view", { name: LINE_PHOTO }) }).locator("img"),
  ).toBeAttached({
    timeout: 60_000,
  });
  const row = a.locator("[data-link-row]").first();
  await expect(row).toContainText("Works until");
  await expect(row).toContainText("Anyone with it can ask to join.");
});

const LONG_NAME = "Alexandra Montgomery-Featherstonehaugh";

async function expectRowFits(page: Page, name: string) {
  const original = page.viewportSize();
  await page.setViewportSize({ width: 360, height: 800 });
  const buttons = [
    copyText("album.make_a_viewer", { name: name }),
    copyText("album.remove_name", { name: name }),
  ].map((label) => page.getByRole("button", { name: label, exact: true }));
  const colours: string[] = [];
  for (const button of buttons) {
    await expect(button).toBeVisible();
    expect(
      must((await button.boundingBox()) ?? undefined, { what: "button box" }).height,
    ).toBeGreaterThanOrEqual(44);
    expect(await button.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    colours.push(await button.evaluate((el) => getComputedStyle(el).color));
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  expect(colours[1]).not.toBe(colours[0]);
  if (original) await page.setViewportSize(original);
}

/** Records the text of every toast the page shows from now on, once per toast (the list re-inserts a toast's node when others move). Call again after a navigation. */
async function recordToasts(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    const win = window;
    win.__toasts = win.__toasts ?? [];
    const seen = new Set<string | null>();
    new MutationObserver((records) => {
      for (const r of records) {
        for (const n of r.addedNodes) {
          if (!(n instanceof Element)) continue;
          const toasts = n.matches(".justus-toast")
            ? [n]
            : [...n.querySelectorAll(".justus-toast")];
          for (const t of toasts) {
            const key = t.getAttribute("data-motion-key");
            if (seen.has(key)) continue;
            seen.add(key);
            win.__toasts?.push(t.textContent?.trim() ?? "");
          }
        }
      }
    }).observe(document.body, { childList: true, subtree: true });
  });
  return () => page.evaluate(() => window.__toasts ?? []);
}

test("A accepts B as a Viewer: B sees the photo, has no Add photos button, A's Members shows B as Viewer", async ({
  instancePages,
}) => {
  test.setTimeout(150_000);
  const [a, b] = instancePages;
  await skipIntro([a, b]);
  const album = "Viewer trip";
  // A's first answer never leaves A's phone; frames are decoded as text to find it.
  let blockAnswer = true;
  await a.routeWebSocket(/.*/, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((m) => {
      const text = typeof m === "string" ? m : Buffer.from(m).toString("latin1");
      if (blockAnswer && text.includes('"photos.respond"')) return;
      server.send(m);
    });
    server.onMessage((m) => ws.send(m));
  });
  await createAlbum(a, { name: album, file: PHOTO, colour: 11 });
  const link = await copyInviteLink(a);
  await askToJoin(b, { link, _album: album });

  await expect(a.getByText(copyText("album.wants_to_join", { folderName: album }))).toBeVisible({
    timeout: 60_000,
  });
  await expect(a.getByText(copyText("add_friend_sheet.viewer_meaning"))).toBeVisible();
  await a.getByRole("button", { name: copyText("album.accept_as_viewer"), exact: true }).click();

  const card = a.locator("li", { hasText: copyText("album.wants_to_join", { folderName: album }) });
  await expect(card.getByRole("alert")).toContainText("Couldn't connect", { timeout: 40_000 });
  await expect(a.locator("[data-member-key]")).toHaveCount(1);
  expect(b.url()).not.toMatch(/\/albums\//);
  blockAnswer = false;
  // A phone.
  await a.setViewportSize({ width: 390, height: 844 });
  await card.getByRole("button", { name: copyText("error_banner.retry") }).click();
  const isIn = a.locator(`[data-motion-key="section:accepted"]`);
  await expect(isIn).toContainText(/\S is in/);
  await expect(isIn).toBeVisible({ timeout: 15_000 });
  await expect(a.locator("[data-member-key]")).toHaveCount(2);
  await expect(a.locator(".justus-toast")).toHaveCount(0);
  await a.getByRole("link", { name: copyText("album.see_photos"), exact: true }).click();
  await expect(a).toHaveURL(/\/albums\/[^/]+$/);
  await a.goBack();
  await expect(a.locator(`[data-motion-key="section:accepted"]`)).toHaveCount(0);

  await expect(b).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });
  const bImg = b
    .getByRole("button", { name: copyText("gallery.view", { name: PHOTO }) })
    .locator("img");
  await expect(bImg).toBeAttached({ timeout: 60_000 });
  await expect(b.getByText(copyText("album.you_can_see_every_photo"))).toBeVisible({
    timeout: 60_000,
  });
  await expect(
    b.getByRole("button", {
      name: copyText("friend_sheet.add_to_album_label", { name: "photos", albumName: album }),
    }),
  ).toHaveCount(0);
  const bToasts = await recordToasts(b);

  const members = a.locator("section", {
    has: a.getByRole("heading", { name: copyText("album.members") }),
  });
  const row = members.locator("li", { has: a.locator('[data-copy-id="member.role_viewer"]') });
  await expect(row).toBeVisible({ timeout: 60_000 });
  await expect(row.locator(connectedDot())).toBeVisible({ timeout: 30_000 });

  await row.getByRole("button", { name: /^Let .* add photos and videos$/ }).click();
  await expect(
    b.getByRole("button", {
      name: copyText("friend_sheet.add_to_album_label", { name: "photos", albumName: album }),
    }),
  ).toBeVisible({
    timeout: 60_000,
  });
  await expect
    .poll(async () =>
      (await bToasts()).filter((t) => t.endsWith("let you add photos and videos to Viewer trip")),
    )
    .toHaveLength(1);
  expect((await bToasts()).filter((t) => /stopped you adding photos/.test(t))).toEqual([]);
});

test("A makes B a Viewer: B loses Add photos, B's photo stays on both phones; A removes B: B is no longer in the album and keeps the photo", async ({
  instancePages,
}) => {
  test.setTimeout(240_000);
  const [a, b] = instancePages;
  await skipIntro([a, b]);
  const album = "Kept trip";
  const kept = "hub-kept.png";
  await createAlbum(a, { name: album, file: PHOTO, colour: 11 });
  const link = await copyInviteLink(a);
  await b.goto("/settings");
  const bName = b.getByRole("textbox", { name: copyText("settings.your_name"), exact: true });
  await bName.fill(LONG_NAME);
  await b.getByRole("button", { name: copyText("friend_sheet.save"), exact: true }).click();
  await expect(bName).toHaveValue(LONG_NAME);
  await askToJoin(b, { link, _album: album });

  await expect(a.getByText(copyText("album.wants_to_join", { folderName: album }))).toBeVisible({
    timeout: 60_000,
  });
  const bFirst = await recordToasts(b);
  await a
    .getByRole("button", { name: copyText("album.accept_as_collaborator"), exact: true })
    .click();
  await expect(b).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });
  await expect(
    b.getByRole("button", {
      name: copyText("friend_sheet.add_to_album_label", { name: "photos", albumName: album }),
    }),
  ).toBeVisible({
    timeout: 60_000,
  });
  expect(
    (await bFirst()).filter((t) => /stopped you adding photos|let you add photos/.test(t)),
  ).toEqual([]);

  await b.setInputFiles("input[type=file]", {
    name: kept,
    mimeType: "image/png",
    buffer: pngOf(...runColour(23)),
  });
  await a.getByRole("link", { name: copyText("album.see_photos_in_this_album") }).click();
  await expect(
    a.getByRole("button", { name: copyText("gallery.view", { name: kept }) }),
  ).toBeVisible({ timeout: 60_000 });
  await a
    .getByRole("link", { name: /Invite & members/ })
    .first()
    .click();

  // Reload on the members page: the case where its buttons used to do nothing.
  await a.reload();
  const aToasts = await recordToasts(a);
  const members = a.locator("section", {
    has: a.getByRole("heading", { name: copyText("album.members") }),
  });
  await expect(members).toBeVisible({ timeout: 60_000 });
  await expectRowFits(a, LONG_NAME);
  await members.getByRole("button", { name: /^Stop .* adding photos and videos$/ }).click();
  await a.getByRole("button", { name: copyText("album.make_viewer"), exact: true }).click();
  await expect(a.getByText(/can only look now$/)).toBeVisible({ timeout: 60_000 });

  await expect(
    b.getByRole("button", {
      name: copyText("friend_sheet.add_to_album_label", { name: "photos", albumName: album }),
    }),
  ).toHaveCount(0, {
    timeout: 60_000,
  });
  await expect(b.getByText(copyText("album.you_can_see_every_photo"))).toBeVisible({
    timeout: 60_000,
  });
  await expect(members.locator("li", { hasText: copyText("albums.viewer") })).toBeVisible({
    timeout: 60_000,
  });
  await expect
    .poll(async () =>
      (await bFirst()).filter((t) =>
        t.endsWith("stopped you adding photos and videos to Kept trip"),
      ),
    )
    .toHaveLength(1);

  await a.getByRole("link", { name: copyText("album.see_photos_in_this_album") }).click();
  for (const page of [a, b]) {
    await expect(
      page.getByRole("button", { name: copyText("gallery.view", { name: kept }) }),
    ).toBeVisible();
  }
  await b.goto("/sharing");
  const bAfter = await recordToasts(b);
  await b.getByText(album).click();
  await b.getByRole("link", { name: copyText("album.see_photos_in_this_album") }).click();
  await expect(
    b.getByRole("button", { name: copyText("gallery.view", { name: kept }) }),
  ).toBeVisible({ timeout: 60_000 });
  await expect(
    b.getByRole("button", {
      name: copyText("friend_sheet.add_to_album_label", { name: "photos", albumName: album }),
    }),
  ).toHaveCount(0);

  // B gets A's full copy before the removal, so it is a photo B kept.
  await b.getByRole("button", { name: copyText("gallery.view", { name: PHOTO }) }).click();
  await expect(b.locator("[data-holders-row]")).toContainText(
    pattern("holders.on_and_your_phone"),
    {
      timeout: 60_000,
    },
  );
  await b.getByRole("button", { name: copyText("add_friend_sheet.close") }).click();

  await a
    .getByRole("link", { name: /Invite & members/ })
    .first()
    .click();
  const people = a.locator("section", {
    has: a.getByRole("heading", { name: copyText("album.members") }),
  });
  await people.getByRole("button", { name: /^Remove /, exact: false }).click();
  // B added one photo: whether or not A's list has loaded, the sheet says it leaves her album now.
  await expect(a.getByText(/added (leaves|leave) this album on your phone now\./)).toBeVisible();
  await a
    .getByRole("button", { name: copyText("album.remove_2"), exact: true })
    .last()
    .click();
  await expect(a.getByText(`is no longer in ${album}`)).toBeVisible({ timeout: 60_000 });

  await expect(b.getByText(copyText("gallery.you_re_no_longer_in", { name: album }))).toBeVisible({
    timeout: 60_000,
  });
  await expect(b.getByText(/connected now/)).toHaveCount(0);
  await expect(b.locator("[data-presence-dots]")).toHaveCount(0);
  await expect(
    b.getByRole("button", {
      name: copyText("friend_sheet.add_to_album_label", { name: "photos", albumName: album }),
    }),
  ).toHaveCount(0);
  await expect(
    b.getByRole("button", { name: copyText("gallery.view", { name: kept }) }),
  ).toBeVisible();
  await b.goto("/sharing");
  // Other specs on the same hub leave B removed from their own albums: read this album's row.
  await expect(
    b.getByRole("link", {
      name: copyText("albums.invite_members_of", { name: album }),
      exact: true,
    }),
  ).toContainText(copyText("albums.no_longer_in_this_album"), { timeout: 60_000 });
  expect(
    (await bAfter()).filter((t) => /stopped you adding photos|let you add photos/.test(t)),
  ).toEqual([]);
  expect(
    (await aToasts()).filter((t) => /stopped you adding photos|let you add photos/.test(t)),
  ).toEqual([]);

  // A deletes the photo B kept: B's phone still says only its own copy, also after a reload.
  await a.getByRole("link", { name: copyText("album.see_photos_in_this_album") }).click();
  await a.getByRole("button", { name: copyText("gallery.view", { name: PHOTO }) }).click();
  await a.getByRole("button", { name: copyText("lightbox.more_options") }).click();
  await a.getByRole("menuitem", { name: copyText("lightbox.delete_2") }).click();
  const deleteDialog = a.locator("wa-dialog[open]", {
    hasText: copyText("lightbox.delete", { name: PHOTO }),
  });
  await deleteDialog.getByRole("button", { name: copyText("lightbox.delete_2") }).click();
  await expect(
    a.getByRole("button", { name: copyText("gallery.view", { name: PHOTO }) }),
  ).toHaveCount(0, {
    timeout: 60_000,
  });

  await b.getByText(album).click();
  await b.getByRole("link", { name: copyText("album.see_photos_in_this_album") }).click();
  await b.getByRole("button", { name: copyText("gallery.view", { name: PHOTO }) }).click();
  await expectOwnCopyOnly(b);
  await b.reload();
  await b.getByRole("button", { name: copyText("gallery.view", { name: PHOTO }) }).click();
  await expectOwnCopyOnly(b);
});

test("Back trip: A removes B while C waits on the same link; C is told the link was replaced; B's old link no longer works, B asks with A's new link, A accepts: B has the album once", async ({
  instancePages,
}) => {
  test.setTimeout(240_000);
  const [a, b, c] = instancePages;
  await skipIntro([a, b, c]);
  const album = `Back trip ${Date.now().toString(36)}`;
  await createAlbum(a, { name: album, file: PHOTO, colour: 31 });
  const link = await copyInviteLink(a);
  await askToJoin(b, { link, _album: album });
  await expect(a.getByText(copyText("album.wants_to_join", { folderName: album }))).toBeVisible({
    timeout: 60_000,
  });
  await a
    .getByRole("button", { name: copyText("album.accept_as_collaborator"), exact: true })
    .click();
  await expect(
    b.getByRole("button", {
      name: copyText("friend_sheet.add_to_album_label", { name: "photos", albumName: album }),
    }),
  ).toBeVisible({
    timeout: 60_000,
  });
  await askToJoin(c, { link, _album: album });
  await expect(a.getByText(copyText("album.wants_to_join", { folderName: album }))).toBeVisible({
    timeout: 60_000,
  });

  const members = a.locator("section", {
    has: a.getByRole("heading", { name: copyText("album.members") }),
  });
  await expect(members.getByRole("button", { name: /^Remove /, exact: false })).toBeVisible({
    timeout: 60_000,
  });
  await members.getByRole("button", { name: /^Remove /, exact: false }).click();
  await a
    .getByRole("button", { name: copyText("album.remove_2"), exact: true })
    .last()
    .click();
  await expect(a.getByText(`is no longer in ${album}.`)).toBeVisible({
    timeout: 60_000,
  });
  await expect(
    a.getByRole("status").filter({ hasText: `is no longer in ${album}.` }),
    "remove · Ada: the toast is said once",
  ).toHaveCount(1);
  await expect(a.getByText(copyText("album.wants_to_join", { folderName: album }))).toHaveCount(0, {
    timeout: 30_000,
  });
  const replacedSheet = c.getByRole("dialog", { name: /replaced this link\.$/ });
  await expect(replacedSheet).toBeVisible({ timeout: 60_000 });
  await expect(
    replacedSheet.getByText(copyText("join_request.your_request_wasn_t_answered")),
  ).toBeVisible();
  await expect(
    replacedSheet.getByRole("button", { name: copyText("invite.cancel_request") }),
  ).toHaveCount(0);
  await replacedSheet
    .getByRole("button", { name: copyText("add_friend_sheet.close"), exact: true })
    .click();
  await c.goto("/join");
  await expect(c.getByRole("button", { name: new RegExp(`${album}$`) })).toHaveCount(0);
  await c.reload();
  await expect(c.getByRole("button", { name: new RegExp(`${album}$`) })).toHaveCount(0);
  const replaced = a.getByText("was removed, so your old invite link stopped working");
  await expect(replaced).toBeVisible({ timeout: 60_000 });
  await expect(
    a
      .getByRole("status")
      .filter({ hasText: "was removed, so your old invite link stopped working" }),
    "remove · Ada: the old-link line is not announced",
  ).toHaveCount(0);
  await expect(a.getByText("Works until")).toHaveCount(0);
  await expect(b.getByText(copyText("gallery.you_re_no_longer_in", { name: album }))).toBeVisible({
    timeout: 60_000,
  });

  await b.goto("/join");
  await b.getByLabel(copyText("albums.invite_link")).fill(link);
  await b.getByRole("button", { name: copyText("albums.ask_to_join"), exact: true }).click();
  await expect(b.getByRole("alert")).toHaveText(
    /^.+ replaced this link\. Ask .+ for the new link\.$/,
    { timeout: 20_000 },
  );

  await a.evaluate(() => navigator.clipboard.writeText(""));
  await a
    .getByRole("button", {
      name: new RegExp(
        `^(${[copyText("invite.copy_invite_link"), copyText("invite.copy_link"), copyText("invite.make_a_new_link")].join("|")})$`,
      ),
    })
    .click();
  await expect
    .poll(() => a.evaluate(() => navigator.clipboard.readText()))
    .toMatch(/^https:\/\/anderscan\.github\.io\/justus\/join\/#i=/);
  const newLink = await a.evaluate(() => navigator.clipboard.readText());
  expect(newLink).not.toBe(link);
  await expect(replaced).toHaveCount(0);
  await expect(a.getByText("Works until")).toBeVisible();

  await askToJoin(b, { link: newLink, _album: album });
  await expect(a.getByText(copyText("album.wants_to_join", { folderName: album }))).toBeVisible({
    timeout: 60_000,
  });
  const card = a.locator("li.ui-request-card", {
    hasText: copyText("album.wants_to_join", { folderName: album }),
  });
  await expect(card.locator('[data-copy-id="album.removed_by_you"]')).toHaveText(
    pattern("album.removed_by_you"),
  );
  await a
    .getByRole("button", { name: copyText("album.accept_as_collaborator"), exact: true })
    .click();

  await expect(async () => {
    await b.goto("/sharing");
    await expect(b.getByText(album, { exact: true })).toHaveCount(1, { timeout: 5_000 });
    const row = b.getByRole("link", {
      name: copyText("albums.invite_members_of", { name: album }),
      exact: true,
    });
    await expect(row).toContainText(copyText("albums.collaborator"), { timeout: 5_000 });
    await expect(row).not.toContainText(copyText("albums.no_longer_in_this_album"));
  }).toPass({ timeout: 90_000 });
});

test("A saves B as a friend from the Members list and the name stays after a reload", async ({
  instancePages,
}) => {
  test.setTimeout(150_000);
  const [a, b] = instancePages;
  await skipIntro([a, b]);
  await createAlbum(a, { name: FRIEND_ALBUM, file: PHOTO, colour: 11 });
  const link = await copyInviteLink(a);
  await askToJoin(b, { link, _album: FRIEND_ALBUM });
  await expect(
    a.getByText(copyText("album.wants_to_join", { folderName: FRIEND_ALBUM })),
  ).toBeVisible({ timeout: 60_000 });
  await a
    .getByRole("button", { name: copyText("album.accept_as_collaborator"), exact: true })
    .click();
  await expect(b).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });

  const members = a.locator("section", {
    has: a.getByRole("heading", { name: copyText("album.members") }),
  });
  const row = members
    .locator("li", { has: a.locator(connectedDot()) })
    .filter({ hasNot: a.getByText("(you)") });
  const tap = row.getByRole("button").first();
  await expect(tap).toBeVisible({ timeout: 60_000 });
  const ownName = (((await tap.locator("p").first().innerText()) ?? "").split("·")[0] ?? "").trim();
  await tap.click();
  const aWords = a.locator("[data-friend-words]");
  await expect(aWords).toHaveText(/^[a-z]+( [a-z]+){3}$/, { timeout: 30_000 });
  const sameWords = (await aWords.innerText()).trim();
  await a
    .getByRole("button", { name: copyText("friend_sheet.add_to_friends"), exact: true })
    .click();
  await a.getByRole("textbox", { name: copyText("friend_sheet.name"), exact: true }).fill("Sam");
  await a.getByRole("button", { name: copyText("friend_sheet.save"), exact: true }).click();
  await expect(
    a.getByText(copyText("friend_sheet.saved_as_a_friend", { name: "Sam" })),
  ).toBeVisible();
  await expect(row.getByText("Sam", { exact: false }).first()).toBeVisible();
  await expect(row.getByText(words("album.friend"), { exact: true })).toBeVisible();
  await expect(row.getByText(ownName, { exact: true })).toBeVisible();

  await b.getByRole("link", { name: /^Invite & members/ }).click();
  const bMembers = b.locator("section", {
    has: b.getByRole("heading", { name: copyText("album.members") }),
  });
  const bTap = bMembers
    .locator("li", { has: b.locator(connectedDot()) })
    .filter({ hasNot: b.getByText("(you)") })
    .getByRole("button")
    .first();
  await expect(bTap).toBeVisible({ timeout: 60_000 });
  await bTap.click();
  await expect(
    b.getByText(copyText("friend_sheet.check_its_name", { name: "" }).trim(), { exact: false }),
  ).toBeVisible();
  await expect(b.locator("[data-friend-words]")).toHaveText(sameWords);

  await a.reload();
  await a.goto("/sharing");
  await a.getByText(FRIEND_ALBUM).click();
  await expect(
    a
      .locator("li", { hasText: words("album.friend") })
      .getByText("Sam")
      .first(),
  ).toBeVisible({ timeout: 30_000 });
});

test("B asks by link, A declines, B taps Ask again, A sees Declined earlier and accepts, B sees the photo", async ({
  instancePages,
}) => {
  test.setTimeout(240_000);
  const [a, b] = instancePages;
  await skipIntro([a, b]);
  await createAlbum(a, { name: REASK_ALBUM, file: REASK_PHOTO, colour: 23 });
  const link = await copyInviteLink(a);
  await askToJoin(b, { link, _album: REASK_ALBUM });

  await expect(
    a.getByText(copyText("album.wants_to_join", { folderName: REASK_ALBUM })),
  ).toBeVisible({ timeout: 60_000 });
  await a.getByRole("button", { name: copyText("album.decline") }).click();

  await expect(b.getByText(/didn.t accept your request/)).toBeVisible({ timeout: 60_000 });
  await expect(a.locator(".justus-toast", { hasText: /^Declined/ })).toHaveCount(0, {
    timeout: 10_000,
  });
  await a.reload();
  await expect(a.locator("[data-declined-line] p").first()).toHaveText(
    pattern("album.declined_at"),
    {
      timeout: 30_000,
    },
  );
  await expect(b.locator("img")).toHaveCount(0);
  await b.getByRole("button", { name: copyText("invite.ask_again"), exact: true }).click();
  await expect(
    b.getByRole("dialog", { name: pattern("invite.waiting_for_to_let_you_in") }),
  ).toBeVisible({ timeout: 20_000 });
  await expect(
    a.getByText(copyText("album.wants_to_join", { folderName: REASK_ALBUM })),
  ).toBeVisible({ timeout: 60_000 });
  await expect(
    a.locator("li", { hasText: copyText("album.wants_to_join", { folderName: REASK_ALBUM }) }),
  ).toContainText(copyText("album.declined", { requesterName: "earlier" }));
  await expect(a.locator("[data-declined-line]")).toHaveCount(0);
  await a
    .getByRole("button", { name: copyText("album.accept_as_collaborator"), exact: true })
    .click();

  await expect(b).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });
  const bImg = b
    .getByRole("button", { name: copyText("gallery.view", { name: REASK_PHOTO }) })
    .locator("img");
  await expect(bImg).toBeAttached({ timeout: 60_000 });
  await expect
    .poll(() => bImg.evaluate((i: HTMLImageElement) => i.naturalWidth), { timeout: 60_000 })
    .toBeGreaterThan(0);
});

test("B asks by link, A declines twice, B reads it and has only Close", async ({
  instancePages,
}) => {
  test.setTimeout(240_000);
  const [a, b] = instancePages;
  await skipIntro([a, b]);
  await createAlbum(a, { name: TWICE_ALBUM, file: PHOTO, colour: 37 });
  const link = await copyInviteLink(a);
  const wantsToJoin = words("album.wants_to_join", { folderName: TWICE_ALBUM });
  await askToJoin(b, { link, _album: TWICE_ALBUM });

  await expect(a.getByRole("listitem").filter({ hasText: wantsToJoin })).toBeVisible({
    timeout: 60_000,
  });
  await expect(
    b.getByRole("dialog", { name: pattern("invite.waiting_for_to_let_you_in") }),
  ).toBeVisible();
  await a.getByRole("button", { name: words("album.decline"), exact: true }).click();

  await expect(b.getByRole("button", { name: words("invite.ask_again"), exact: true })).toBeVisible(
    { timeout: 60_000 },
  );
  await b.getByRole("button", { name: words("invite.ask_again"), exact: true }).click();
  await expect(a.getByRole("listitem").filter({ hasText: wantsToJoin })).toContainText(
    words("album.declined_earlier"),
    { timeout: 60_000 },
  );
  await a.getByRole("button", { name: words("album.decline"), exact: true }).click();

  const twice = b.getByRole("dialog", { name: pattern("invite.didn_t_accept_your_request_twice") });
  await expect(twice).toBeVisible({ timeout: 60_000 });
  await expect(twice.getByRole("button")).toHaveCount(1);
  await expect(twice.getByRole("button")).toHaveText(words("invite.close"));
  await expect(b.getByRole("button", { name: words("invite.ask_again"), exact: true })).toHaveCount(
    0,
  );
  await expect(twice.getByText(pattern("invite.you_can_ask_again"))).toHaveCount(0);

  await twice.getByRole("button", { name: words("invite.close"), exact: true }).click();
  await expect(twice).toHaveCount(0);
  await expect(b.getByRole("button", { name: words("gallery.view", { name: PHOTO }) })).toHaveCount(
    0,
  );
});

test("B asks by link, A turns off the links: B is told the link no longer works and sees nothing of the album; B asks with A's new link", async ({
  instancePages,
}) => {
  test.setTimeout(150_000);
  const [a, b] = instancePages;
  await skipIntro([a, b]);
  await createAlbum(a, { name: "Off trip", file: PHOTO, colour: 29 });
  const link = await copyInviteLink(a);
  await askToJoin(b, { link, _album: "Off trip" });

  await expect(
    a.getByText(copyText("album.wants_to_join", { folderName: "Off trip" })),
  ).toBeVisible({ timeout: 60_000 });
  await a.getByRole("button", { name: copyText("invite.turn_off_links_you_sent_2") }).click();
  await a.getByRole("button", { name: copyText("invite.turn_off"), exact: true }).click();
  await expect(
    a.getByText(copyText("album.wants_to_join", { folderName: "Off trip" })),
  ).toHaveCount(0);

  const sheet = b.getByRole("dialog", { name: /turned off this link\.$/ });
  await expect(sheet).toBeVisible({ timeout: 60_000 });
  await expect(
    sheet.getByText(copyText("join_request.your_request_wasn_t_answered")),
  ).toBeVisible();
  await expect(
    sheet.getByText(/^Ask .+ for a new link if you still want to join\.$/),
  ).toBeVisible();
  await expect(
    sheet.getByRole("button", { name: copyText("invite.cancel_request"), exact: true }),
  ).toHaveCount(0);
  await expect(
    sheet.getByRole("button", { name: copyText("add_friend_sheet.close"), exact: true }),
  ).toBeVisible();
  await expect(b.locator("img")).toHaveCount(0);
  await expect(b.getByText(PHOTO)).toHaveCount(0);
  await expect(b.getByRole("link", { name: /Invite & members/ })).toHaveCount(0);

  await sheet
    .getByRole("button", { name: copyText("add_friend_sheet.close"), exact: true })
    .click();
  await b.goto("/join");
  const row = b.getByRole("button", { name: /Off trip$/ });
  await expect(row).toHaveCount(0);
  await b.reload();
  await expect(row).toHaveCount(0);

  await b.getByLabel(copyText("albums.invite_link")).fill(link);
  await b.getByRole("button", { name: copyText("albums.ask_to_join"), exact: true }).click();
  await expect(b.getByRole("alert")).toHaveText(
    /^.+ turned off this link\. Ask .+ for a new link if you still want to join\.$/,
    { timeout: 20_000 },
  );
  await expect(b.getByRole("dialog")).toHaveCount(0);
  await expect(
    a.getByText(copyText("album.wants_to_join", { folderName: "Off trip" })),
  ).toHaveCount(0);

  await a.evaluate(() => navigator.clipboard.writeText(""));
  await a
    .getByRole("button", {
      name: new RegExp(
        `^(${[copyText("invite.send_invite_link"), copyText("invite.copy_invite_link")].join("|")})$`,
      ),
    })
    .click({
      timeout: 20_000,
    });
  await expect
    .poll(() => a.evaluate(() => navigator.clipboard.readText()))
    .toMatch(/^https:\/\/anderscan\.github\.io\/justus\/join\/#i=/);
  const newLink = await a.evaluate(() => navigator.clipboard.readText());
  expect(newLink).toMatch(/^https:\/\/anderscan\.github\.io\/justus\/join\/#i=/);
  expect(newLink).not.toBe(link);
  await askToJoin(b, { link: newLink, _album: "Off trip" });
  await expect(
    a.getByText(copyText("album.wants_to_join", { folderName: "Off trip" })),
  ).toBeVisible({ timeout: 60_000 });
  await b.goto("/join");
  await expect(b.getByRole("button", { name: "Link no longer works: Off trip" })).toHaveCount(0);
  await expect(
    b.getByRole("button", {
      name: new RegExp(`^${pattern("albums.waiting_for_to_accept").source}: Off trip$`),
    }),
  ).toBeVisible();

  await b
    .getByRole("button", {
      name: new RegExp(`^${pattern("albums.waiting_for_to_accept").source}: Off trip$`),
    })
    .click();
  await b.getByRole("button", { name: copyText("invite.cancel_request"), exact: true }).click();
  await expect(b.getByRole("button", { name: /Off trip/ })).toHaveCount(0);
});

test("A turns off the links before anyone asks: C is told under the box, never sees a dialog, and A gets no request", async ({
  instancePages,
}) => {
  test.setTimeout(150_000);
  const [a, , c] = instancePages;
  await skipIntro([a, c]);
  await createAlbum(a, { name: "Closed trip", file: PHOTO, colour: 33 });
  const link = await copyInviteLink(a);
  await a.getByRole("button", { name: copyText("invite.turn_off_links_you_sent_2") }).click();
  await a.getByRole("button", { name: copyText("invite.turn_off"), exact: true }).click();
  await expect(a.getByText(copyText("invite.links_turned_off_links_you"))).toBeVisible();

  await c.goto("/join");
  await c.getByLabel(copyText("albums.invite_link")).fill(link);
  await c.getByRole("button", { name: copyText("albums.ask_to_join"), exact: true }).click();
  await expect(c.getByRole("alert")).toHaveText(
    /^.+ turned off this link\. Ask .+ for a new link if you still want to join\.$/,
    { timeout: 20_000 },
  );
  await expect(c.getByRole("dialog")).toHaveCount(0);
  await expect(c.getByRole("button", { name: /Closed trip/ })).toHaveCount(0);
  await expect(
    a.getByText(copyText("album.wants_to_join", { folderName: "Closed trip" })),
  ).toHaveCount(0);
});

test("B asks from the first-run screen, closes the waiting sheet, A accepts, B opens the album by itself", async ({
  instancePages,
}) => {
  test.setTimeout(150_000);
  // The third phone has no album yet; a phone with one skips the intro this test starts on.
  const [a, , b] = instancePages;
  await skipIntro([a]);
  await createAlbum(a, { name: ALBUM, file: PHOTO, colour: 31 });
  const link = await copyInviteLink(a);

  // A fresh phone: the terms come first, then the welcome screen.
  await b.goto("/");
  await expect(b.getByRole("heading", { name: copyText("terms.before_you_start") })).toBeVisible();
  await b.getByRole("button", { name: copyText("terms.agree") }).click();
  await expect(b).toHaveURL(/\/welcome/);
  await b.getByRole("button", { name: copyText("welcome.skip") }).click();
  await b.getByLabel(copyText("settings.your_name")).fill("Ben");
  await b.getByRole("button", { name: copyText("welcome.continue"), exact: true }).click();
  await expect(b.getByRole("heading", { name: copyText("welcome.start_sharing") })).toBeVisible();

  await b.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await b.evaluate((l) => navigator.clipboard.writeText(l), link);
  await b.getByRole("button", { name: copyText("albums.paste_from_clipboard") }).click();
  await expect(b.getByLabel(copyText("albums.invite_link"))).toHaveValue(link);
  await b.getByRole("button", { name: copyText("albums.ask_to_join"), exact: true }).click();
  const waiting = b.getByRole("dialog", { name: pattern("invite.waiting_for_to_let_you_in") });
  await expect(waiting).toBeVisible({ timeout: 20_000 });
  await waiting
    .getByRole("button", { name: copyText("add_friend_sheet.close") })
    .first()
    .click();
  await expect(b.getByRole("dialog")).toHaveCount(0);
  await expect(b).toHaveURL(/\/welcome/);
  await expect(b.getByRole("region", { name: copyText("albums.waiting_to_join") })).toContainText(
    /Waiting for .+ to accept/,
  );
  await expect(b.getByLabel(copyText("albums.invite_link"))).toHaveValue("");
  await expect(b.getByRole("region", { name: copyText("albums.waiting_to_join") })).toHaveCount(1);

  await expect(a.getByText(copyText("album.wants_to_join", { folderName: ALBUM }))).toBeVisible({
    timeout: 60_000,
  });
  await a.getByRole("button", { name: copyText("album.accept_as_viewer"), exact: true }).click();
  const t0 = Date.now();

  await expect(b).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });
  const bImg = b
    .getByRole("button", { name: copyText("gallery.view", { name: PHOTO }) })
    .locator("img");
  await expect(bImg).toBeAttached({ timeout: 60_000 });
  await expect
    .poll(() => bImg.evaluate((i: HTMLImageElement) => i.naturalWidth), { timeout: 60_000 })
    .toBeGreaterThan(0);
  await expect(b.getByText(copyText("gallery.this_album_isn_t_on"))).toHaveCount(0);
  test.info().annotations.push({
    type: "accept-to-album-ms",
    description: String(Date.now() - t0),
  });
});

test("B reloads while waiting, A declines, B sees the decline on Photos", async ({
  instancePages,
}) => {
  test.setTimeout(150_000);
  const [a, b] = instancePages;
  await skipIntro([a, b]);
  await createAlbum(a, { name: RELOAD_ALBUM, file: RELOAD_PHOTO, colour: 47 });
  const link = await copyInviteLink(a);
  await askToJoin(b, { link, _album: RELOAD_ALBUM });
  await b
    .getByRole("dialog", { name: pattern("invite.waiting_for_to_let_you_in") })
    .getByRole("button", { name: copyText("add_friend_sheet.close") })
    .first()
    .click();
  const waitingRow = b
    .getByRole("region", { name: copyText("albums.waiting_to_join") })
    .getByRole("listitem")
    .filter({ hasText: RELOAD_ALBUM });
  await expect(waitingRow).toHaveCount(1);
  await expect(waitingRow).toContainText(/Waiting for .+ to accept/);
  await expect(b.getByLabel(copyText("albums.invite_link"))).toHaveValue("");
  await b.goto("/");
  await expect(b.getByRole("region", { name: copyText("albums.waiting_to_join") })).toBeVisible({
    timeout: 20_000,
  });

  await expect(
    a.getByText(copyText("album.wants_to_join", { folderName: RELOAD_ALBUM })),
  ).toBeVisible({ timeout: 60_000 });
  await a.getByRole("button", { name: copyText("album.decline") }).click();

  await expect(b.getByText(/didn.t accept your request/)).toBeVisible({ timeout: 60_000 });
  await b.getByRole("button", { name: copyText("gallery.ask_not_now"), exact: true }).click();
  await expect(waitingRow).toHaveCount(0);
  await expect(
    b.getByRole("button", { name: copyText("gallery.view", { name: RELOAD_PHOTO }) }),
  ).toHaveCount(0);
});

test("A adds friend B to a new album without a link; B joins and sees the photo", async ({
  instancePages,
}) => {
  test.setTimeout(240_000);
  const [a, b] = instancePages;
  await skipIntro([a, b]);
  await createAlbum(a, { name: FRIEND_ALBUM, file: PHOTO, colour: 11 });
  const firstLink = await copyInviteLink(a);
  await askToJoin(b, { link: firstLink, _album: FRIEND_ALBUM });
  await expect(
    a.getByText(copyText("album.wants_to_join", { folderName: FRIEND_ALBUM })),
  ).toBeVisible({ timeout: 60_000 });
  await a
    .getByRole("button", { name: copyText("album.accept_as_collaborator"), exact: true })
    .click();
  await expect(b).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });

  const members = a.locator("section", {
    has: a.getByRole("heading", { name: copyText("album.members") }),
  });
  const tap = members
    .locator("li", { has: a.locator(connectedDot()) })
    .filter({ hasNot: a.getByText("(you)") })
    .getByRole("button")
    .first();
  await expect(tap).toBeVisible({ timeout: 60_000 });
  await tap.click();
  // The instances outlive a test, so an earlier test may already have saved B as Sam.
  const add = a.getByRole("button", { name: copyText("friend_sheet.add_to_friends"), exact: true });
  const known = a.getByText(copyText("friend_sheet.saved_as_a_friend_2"));
  await expect(add.or(known)).toBeVisible();
  if (await add.isVisible()) {
    await add.click();
    await a.getByRole("textbox", { name: copyText("friend_sheet.name"), exact: true }).fill("Sam");
    await a.getByRole("button", { name: copyText("friend_sheet.save"), exact: true }).click();
    await expect(
      a.getByText(copyText("friend_sheet.saved_as_a_friend", { name: "Sam" })),
    ).toBeVisible();
  } else {
    await a.getByRole("button", { name: copyText("add_friend_sheet.close"), exact: true }).click();
  }

  const lisbon = "Lisbon trip";
  const lisbonPhoto = "hub-lisbon.png";
  await createAlbum(a, { name: lisbon, file: lisbonPhoto, colour: 83 });
  await a
    .getByRole("link", { name: /Invite & members/ })
    .first()
    .click();
  await a.getByRole("button", { name: copyText("invite.add_a_friend") }).click();
  await a.getByRole("dialog").getByRole("checkbox", { name: "Sam" }).check();
  await a
    .getByRole("button", {
      name: copyText("add_friend_sheet.add_as_viewers", { names: "Sam" }),
      exact: true,
    })
    .click();
  await expect(
    a.getByText(copyText("add_friend_sheet.asked_to_join_as_viewers", { names: "Sam" })),
  ).toBeVisible({
    timeout: 60_000,
  });

  // Hub state persists across tests, so other things may already be waiting for B.
  await b.goto("/");
  const waitingPill = b.getByLabel(/^\d+ waiting for you$/).filter({ visible: true });
  await expect(waitingPill).toBeVisible({ timeout: 60_000 });
  const waitingBefore = Number((await waitingPill.textContent()) ?? "0");
  expect(waitingBefore).toBeGreaterThanOrEqual(1);

  await b.goto("/sharing");
  const invites = b
    .getByRole("listitem")
    .filter({ hasText: copyText("albums.invited_you", { owner: "" }).trim() });
  const invite = invites.filter({ hasText: lisbon });
  await expect(invite).toBeVisible({ timeout: 60_000 });
  await invite.getByRole("button", { name: copyText("albums.join_2") }).click();

  await expect(b).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });
  const bImg = b
    .getByRole("button", { name: copyText("gallery.view", { name: lisbonPhoto }) })
    .locator("img");
  await expect(bImg).toBeAttached({ timeout: 60_000 });
  await expect
    .poll(() => bImg.evaluate((i: HTMLImageElement) => i.naturalWidth), { timeout: 60_000 })
    .toBeGreaterThan(0);
  await expect(b.getByText(copyText("album.you_can_see_every_photo"))).toBeVisible({
    timeout: 60_000,
  });
  await expect(
    b.getByRole("button", {
      name: copyText("friend_sheet.add_to_album_label", { name: "photos", albumName: lisbon }),
    }),
  ).toHaveCount(0);
  await b.goto("/");
  if (waitingBefore === 1) await expect(waitingPill).toHaveCount(0);
  else await expect(waitingPill).toHaveText(String(waitingBefore - 1));

  await expect(
    a.getByText(copyText("gallery.name_wants_to_join", { name: "" }).trim()),
  ).toHaveCount(0);
  const lisbonMembers = a.locator("section", {
    has: a.getByRole("heading", { name: copyText("album.members") }),
  });
  await expect(lisbonMembers.locator("li", { hasText: "Sam" }).first()).toBeVisible({
    timeout: 60_000,
  });
  await expect(lisbonMembers.locator("li", { hasText: "Sam" }).first()).toContainText(
    words("member.role_viewer"),
  );
});

test("A accepts B and C in one tap as Viewers: both land, A's waiting list is empty", async ({
  instancePages,
}) => {
  test.setTimeout(180_000);
  const [a, b, c] = instancePages;
  await skipIntro([a, b, c]);
  const album = "Group trip";
  await createAlbum(a, { name: album, file: PHOTO, colour: 12 });
  const link = await copyInviteLink(a);
  await askToJoin(b, { link, _album: album });
  await askToJoin(c, { link, _album: album });

  await expect(a.getByText(copyText("album.wants_to_join", { folderName: album }))).toHaveCount(2, {
    timeout: 60_000,
  });
  await a.setViewportSize({ width: 390, height: 844 });
  const cards = a.locator('li[data-motion-key^="request:"]');
  await expect(cards).toHaveCount(2);
  for (let i = 0; i < 2; i++) {
    await expect(cards.nth(i).locator(".ui-btn-primary")).toHaveCount(1);
    await expect(cards.nth(i).locator(".ui-btn-primary")).toContainText(
      copyText("album.accept_as_viewer"),
    );
  }
  const allLink = a.getByRole("button", {
    name: copyText("album.accept_all_as_viewers", { count: 2 }),
    exact: true,
  });
  const lastCard = must((await cards.last().boundingBox()) ?? undefined, { what: "last card box" });
  const linkBox = must((await allLink.boundingBox()) ?? undefined, { what: "accept-all link box" });
  expect(linkBox.y).toBeGreaterThanOrEqual(lastCard.y + lastCard.height);
  await allLink.click();
  await expect(
    a.getByRole("dialog", { name: copyText("album.accept_all_sheet_title", { count: 2 }) }),
  ).toBeVisible();
  await a.keyboard.press("Escape");
  await expect(a.getByRole("dialog")).toHaveCount(0);
  await expect(allLink).toBeFocused();
  await allLink.click();
  await a
    .getByRole("button", {
      name: copyText("album.accept_all_sheet_confirm", { count: 2 }),
      exact: true,
    })
    .click();
  await expect(a.getByText(copyText("album.people_are_in_as_viewers", { count: 2 }))).toBeVisible({
    timeout: 30_000,
  });
  await expect(a.getByText(/wants to join/)).toHaveCount(0);

  for (const p of [b, c]) {
    await expect(p).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });
    await expect(p.getByText(copyText("album.you_can_see_every_photo"))).toBeVisible({
      timeout: 60_000,
    });
    await expect(
      p.getByRole("button", {
        name: copyText("friend_sheet.add_to_album_label", { name: "photos", albumName: album }),
      }),
    ).toHaveCount(0);
  }
  const members = a.locator("section", {
    has: a.getByRole("heading", { name: copyText("album.members") }),
  });
  await expect(members.locator("li", { hasText: copyText("albums.viewer") })).toHaveCount(2, {
    timeout: 60_000,
  });
});

test("A saved friend and a stranger with the friend's name ask by link: only the stranger is marked", async ({
  instancePages,
}) => {
  test.setTimeout(360_000);
  const [a, b, c] = instancePages;
  await skipIntro([a, b, c]);
  const first = "Friend first album";
  await createAlbum(a, { name: first, file: PHOTO, colour: 21 });
  await askToJoin(b, { link: await copyInviteLink(a), _album: first });
  await expect(a.getByText(copyText("album.wants_to_join", { folderName: first }))).toBeVisible({
    timeout: 60_000,
  });
  await a
    .getByRole("button", { name: copyText("album.accept_as_collaborator"), exact: true })
    .click();
  await expect(b).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });

  const members = a.locator("section", {
    has: a.getByRole("heading", { name: copyText("album.members") }),
  });
  const tap = members
    .locator("li", { has: a.locator(connectedDot()) })
    .filter({ hasNot: a.getByText("(you)") })
    .getByRole("button")
    .first();
  await expect(tap).toBeVisible({ timeout: 60_000 });
  await tap.click();
  // The instances outlive a test, so an earlier test may already have saved B as Sam.
  const add = a.getByRole("button", { name: copyText("friend_sheet.add_to_friends"), exact: true });
  const known = a.getByText(copyText("friend_sheet.saved_as_a_friend_2"));
  await expect(add.or(known)).toBeVisible();
  if (await add.isVisible()) {
    await add.click();
    await a.getByRole("textbox", { name: copyText("friend_sheet.name"), exact: true }).fill("Sam");
    await a.getByRole("button", { name: copyText("friend_sheet.save"), exact: true }).click();
    await expect(
      a.getByText(copyText("friend_sheet.saved_as_a_friend", { name: "Sam" })),
    ).toBeVisible();
  } else {
    await a.getByRole("button", { name: copyText("add_friend_sheet.close"), exact: true }).click();
  }

  const second = "Friend second album";
  await createAlbum(a, { name: second, file: "friend-second.png", colour: 44 });
  const link = await copyInviteLink(a);
  await askToJoin(b, { link, _album: second });
  const row = a.locator("li", { hasText: copyText("album.wants_to_join", { folderName: second }) });
  await expect(row).toBeVisible({ timeout: 60_000 });
  await expect(row).toContainText("Sam");
  await expect(row).toContainText("Friend");

  await c.goto("/settings");
  const nameInput = c.getByRole("textbox", { name: copyText("settings.your_name"), exact: true });
  // The field first draws the name it had before the settings page loaded it; refill until it holds.
  await expect(async () => {
    await nameInput.fill("sam");
    await expect(nameInput).toHaveValue("sam", { timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  await c.getByRole("button", { name: copyText("friend_sheet.save"), exact: true }).click();
  await expect(nameInput).toHaveValue("sam");
  await askToJoin(c, { link, _album: second });

  const stranger = a.locator("li", {
    hasText: copyText("album.not_your_friend", { clash: "Sam" }),
  });
  await expect(stranger).toBeVisible({ timeout: 60_000 });
  await expect(stranger).toContainText(
    copyText("ask_toast.wants_to_join", { name: "sam", folderName: second }),
  );
  await expect(
    row.filter({ hasNotText: copyText("album.not_your_friend", { clash: "" }).trim() }),
  ).toContainText("Friend");
  await expect(row).toHaveCount(2);
  await expect(a.getByText("typed a friend's name.", { exact: false })).toBeVisible();
  await expect(a.getByRole("button", { name: /^Accept all/ })).toHaveCount(0);
  await stranger
    .getByRole("button", { name: copyText("album.accept_as_viewer"), exact: true })
    .click();
  await expect(c).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });
  const secondMembers = a.locator("section", {
    has: a.getByRole("heading", { name: copyText("album.members") }),
  });
  await expect(
    secondMembers.locator("li", { hasText: copyText("album.not_your_friend", { clash: "Sam" }) }),
  ).toBeVisible({
    timeout: 60_000,
  });
});

test("A takes back the invite sent to friend B: the row goes on A and the invite goes from B's Sharing page", async ({
  instancePages,
}) => {
  test.setTimeout(240_000);
  const [a, b] = instancePages;
  await skipIntro([a, b]);
  await createAlbum(a, { name: FRIEND_ALBUM, file: PHOTO, colour: 11 });
  const firstLink = await copyInviteLink(a);
  await askToJoin(b, { link: firstLink, _album: FRIEND_ALBUM });
  await expect(
    a.getByText(copyText("album.wants_to_join", { folderName: FRIEND_ALBUM })),
  ).toBeVisible({ timeout: 60_000 });
  await a
    .getByRole("button", { name: copyText("album.accept_as_collaborator"), exact: true })
    .click();
  await expect(b).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });

  const members = a.locator("section", {
    has: a.getByRole("heading", { name: copyText("album.members") }),
  });
  const tap = members
    .locator("li", { has: a.locator(connectedDot()) })
    .filter({ hasNot: a.getByText("(you)") })
    .getByRole("button")
    .first();
  await expect(tap).toBeVisible({ timeout: 60_000 });
  await tap.click();
  // The instances outlive a test, so an earlier test may already have saved B as Sam.
  const add = a.getByRole("button", { name: copyText("friend_sheet.add_to_friends"), exact: true });
  const known = a.getByText(copyText("friend_sheet.saved_as_a_friend_2"));
  await expect(add.or(known)).toBeVisible();
  if (await add.isVisible()) {
    await add.click();
    await a.getByRole("textbox", { name: copyText("friend_sheet.name"), exact: true }).fill("Sam");
    await a.getByRole("button", { name: copyText("friend_sheet.save"), exact: true }).click();
    await expect(
      a.getByText(copyText("friend_sheet.saved_as_a_friend", { name: "Sam" })),
    ).toBeVisible();
  } else {
    await a.getByRole("button", { name: copyText("add_friend_sheet.close"), exact: true }).click();
  }

  const porto = "Porto trip";
  await createAlbum(a, { name: porto, file: "hub-lisbon.png", colour: 84 });
  await a
    .getByRole("link", { name: /Invite & members/ })
    .first()
    .click();
  await a.getByRole("button", { name: copyText("invite.add_a_friend") }).click();
  await a.getByRole("dialog").getByRole("checkbox", { name: "Sam" }).check();
  await a
    .getByRole("button", {
      name: copyText("add_friend_sheet.add_as_viewers", { names: "Sam" }),
      exact: true,
    })
    .click();
  await expect(
    a.getByText(copyText("add_friend_sheet.asked_to_join_as_viewers", { names: "Sam" })),
  ).toBeVisible({
    timeout: 60_000,
  });

  const row = a.locator("li", { hasText: copyText("member.invited_can_only_look") }).filter({
    has: a.getByRole("button", {
      name: copyText("invite.take_back_name_s_invite", { name: "Sam" }),
    }),
  });
  await expect(a.getByText(copyText("invite.invited_not_in_yet"))).toBeVisible({ timeout: 60_000 });
  await expect(row).toContainText("Sam");
  await a
    .getByRole("button", { name: copyText("invite.take_back_name_s_invite", { name: "Sam" }) })
    .click();
  await expect(
    a.getByText(copyText("invite.took_back_name_s_invite", { name: "Sam" })),
  ).toBeVisible({ timeout: 60_000 });
  await expect(row).toHaveCount(0);

  await b.goto("/sharing");
  await expect
    .poll(
      async () =>
        b
          .locator("li", { hasText: copyText("albums.invited_you", { owner: "" }).trim() })
          .filter({ hasText: porto })
          .count(),
      {
        timeout: 60_000,
      },
    )
    .toBe(0);
});

test("Ben's welcome: the line greets him, goes once he opens a photo, and the ask button is the grey one", async ({
  instancePages,
}) => {
  test.setTimeout(150_000);
  const [a, b] = instancePages;
  await skipIntro([a, b]);
  const album = "Welcome trip";
  const file = "hub-welcome.png";
  await createAlbum(a, { name: album, file, colour: 71 });
  const link = await copyInviteLink(a);
  await askToJoin(b, { link, _album: album });
  // A's request card arrives over the DHT, so it gets the file's usual long wait.
  await expect(a.getByText(copyText("album.wants_to_join", { folderName: album }))).toBeVisible({
    timeout: 60_000,
  });
  await a.getByRole("button", { name: copyText("album.accept_as_viewer"), exact: true }).click();
  await expect(b).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });

  const welcome = b.getByText(words("notices.now_in_album", { albumName: album }), { exact: true });
  await expect(welcome).toBeVisible();
  const ask = b.locator("[data-ask-to-add]");
  await expect(ask).toHaveClass(/\bui-btn-ghost\b/, { timeout: 60_000 });
  await expect(ask).not.toHaveClass(/\bui-btn-primary\b/);

  // The photo arrives over the DHT too, so the tile gets the long wait.
  const tile = b.getByRole("button", { name: copyText("gallery.view", { name: file }) });
  await expect(tile).toBeVisible({ timeout: 60_000 });
  await tile.click();
  await b.getByRole("button", { name: copyText("add_friend_sheet.close") }).click();
  await expect(welcome).toHaveCount(0);
});

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Browser, Locator, Page } from "@playwright/test";
import { openPeople, startAlbum } from "../album-pages.ts";
import { copyText } from "../copy.js";
import { expect, test } from "../hub/fixtures.ts";
import { openInviteSheet } from "../invite-sheet.ts";
import { askToJoin, copyInviteLink, setName, skipIntro, words } from "../p2p/steps.ts";
import { actAsPhoneApp } from "../phone-app.ts";
import { stillVideo } from "./still-video.ts";

const ROOT = path.resolve(import.meta.dirname, "../..");
const ALBUM = "Summer 2026";
/** Joining, photos and pictures travel between the phones. */
const ARRIVES = { timeout: 90_000 };

const PEOPLE = [
  { name: "Sam", picture: "happy-dog.jpg" },
  { name: "Maya", picture: "grandma.jpg" },
  { name: "Leo", picture: "cat.jpg" },
  { name: "Priya", picture: "vacation.jpg" },
];

/** The newest comes first in the grid; `by` is a place in PEOPLE. */
const ADDED = [
  { file: "lake-family.jpg", by: 1 },
  { file: "cat.jpg", by: 2 },
  { file: "friends-trip.jpg", by: 3 },
  { file: "happy-dog.jpg", by: 0 },
  { file: "baby.jpg", by: 2 },
  { file: "grandma.jpg", by: 1 },
  { file: "vacation.jpg", by: 3, isVideo: true },
  { file: "beach-kids.jpg", by: 1 },
  { file: "swing.jpg", by: 0 },
];

/** CSS pixels at three to one. `shown` is the height of the store's picture. */
const PHONES = {
  ios: { width: 440, height: 956, shown: 956, top: 59, bottom: 34 },
  android: { width: 360, height: 760, shown: 759.34, top: 24, bottom: 24 },
};
type Platform = keyof typeof PHONES;
type Phone = (typeof PHONES)[Platform];

/**
 * The phones that show the invite. The Play image cuts a phone about 544 CSS pixels down, so its phone
 * is a 16:9 one with three navigation buttons: the QR code and the text under it end above the cut.
 */
const INVITE_PHONES: Record<Platform, Phone> = {
  ios: PHONES.ios,
  android: { ...PHONES.android, height: 640, shown: 640, bottom: 48 },
};

interface FileOptions {
  /** Its name in assets/store-photos or assets/sample-photos. */
  file: string;
}

interface PhoneOptions {
  phone: Phone;
  url: string;
}

interface ShootOptions {
  platform: Platform;
  phone: Phone;
  /** The picture's file name, without .png. */
  name: string;
}

interface AlbumOptions {
  platform: Platform;
  /** The path of the album's page on Sam's phone. */
  album: string;
}

function photoPath(file: string): string {
  const store = path.join(ROOT, "assets/store-photos", file);
  return existsSync(store) ? store : path.join(ROOT, "assets/sample-photos", file);
}

async function setPicture(page: Page, options: FileOptions) {
  await page.locator('input[type="file"][accept="image/*"]').setInputFiles(photoPath(options.file));
  const save = page.getByRole("button", { name: copyText("avatar_crop.save"), exact: true });
  await expect(
    page.getByRole("slider", { name: copyText("avatar_crop.zoom_label") }),
  ).toBeVisible();
  await save.last().click();
  await expect(page.locator("img.ui-avatar-lg")).toBeVisible();
}

/** The photo or video of `file` in the grid of the open album. */
function tile(page: Page, options: FileOptions): Locator {
  return page.getByRole("button", { name: options.file });
}

async function expectPicture(page: Page, options: FileOptions) {
  const picture = tile(page, options).locator("img");
  function width() {
    return picture.evaluate((image: HTMLImageElement) => image.naturalWidth);
  }
  await picture.scrollIntoViewIfNeeded(ARRIVES);
  await expect.poll(width, { message: `${options.file} is shown`, ...ARRIVES }).toBeGreaterThan(0);
}

async function addVideo(page: Page, options: FileOptions) {
  const { file } = options;
  const { video, poster } = stillVideo(photoPath(file));
  const query = new URLSearchParams({
    folder: new URL(page.url()).pathname.split("/").at(-1) ?? "",
    quality: "default",
    name: file,
    sha256: createHash("sha256").update(video).digest("hex"),
    size: String(video.length),
    takenAt: String(Date.now()),
    codec: "h264",
    encoder: "phone",
    poster: String(poster.length),
  });
  const answer = await page.request.post(`/photos/video?${query}`, {
    data: Buffer.concat([poster, video]),
  });
  expect(answer.status(), await answer.text()).toBe(200);
}

/** Sam's phone as the store shows it: the app's own layout under a real status bar. */
async function openPhone(browser: Browser, options: PhoneOptions) {
  const { phone, url } = options;
  const { width, height, top, bottom } = phone;
  const context = await browser.newContext({
    baseURL: url,
    viewport: { width, height },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  await skipIntro([page]);
  // A phone on WiFi, with App lock on.
  await actAsPhoneApp(page, {
    "lock.status": () => ({ available: true, enabled: true }),
    "network.read": () => ({ mobileData: false }),
  });
  const devtools = await context.newCDPSession(page);
  const insets = { top, bottom, left: 0, right: 0 };
  await devtools.send("Emulation.setSafeAreaInsetsOverride", { insets });
  return page;
}

async function shoot(page: Page, options: ShootOptions) {
  const { platform, phone, name } = options;
  const { width, shown } = phone;
  const bar = readFileSync(path.join(import.meta.dirname, `status-bar-${platform}.png`));
  await page.evaluate((barPng) => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    document.querySelector("[data-status-bar]")?.remove();
    const image = new Image();
    image.dataset.statusBar = "";
    image.src = `data:image/png;base64,${barPng}`;
    // Under a sheet's backdrop, which then dims it as on a phone.
    image.style.cssText = "position:fixed;inset:0 0 auto;width:100%;z-index:40;pointer-events:none";
    document.body.append(image);
    return image.decode();
  }, bar.toString("base64"));
  await expect
    .poll(() => page.evaluate(() => [...document.images].every((image) => image.complete)))
    .toBe(true);
  await page.screenshot({
    path: path.join(ROOT, "store-listing/captures", platform, `${name}.png`),
    clip: { x: 0, y: 0, width, height: shown },
    animations: "disabled",
  });
}

async function openMenu(page: Page) {
  await page.getByRole("button", { name: copyText("album.more_options") }).click();
  return page.getByRole("menuitemcheckbox", { name: words("keep_all.title") });
}

async function takeAll(page: Page, options: AlbumOptions) {
  const { platform, album } = options;
  const phone = PHONES[platform];
  await page.goto(album);
  for (const { file } of ADDED) await expectPicture(page, { file });
  // Seen once, the photos lose their New mark.
  await page.goto("/albums");
  // A status line leaves an empty row above the photos until the page is opened again.
  await expect(async () => {
    await page.goto(album);
    for (const { file } of ADDED) await expectPicture(page, { file });
    await expect(page.locator("[data-photo-status]")).toHaveCount(0, { timeout: 1_000 });
  }).toPass(ARRIVES);
  await page.evaluate(() => scrollTo(0, 0));
  await shoot(page, { platform, phone, name: "album" });

  const allSaved = copyText("gallery.saved_count", { here: ADDED.length, total: ADDED.length });
  const keep = await openMenu(page);
  if ((await keep.getAttribute("aria-checked")) !== "true") {
    await keep.click();
    await expect(keep).toBeHidden();
  }
  // An open menu keeps the count it opened with, so it is opened again until all are saved.
  await expect(async () => {
    await page.goto(album);
    await openMenu(page);
    await expect(keep).toContainText(allSaved, { timeout: 2_000 });
  }).toPass(ARRIVES);
  await expect(keep).toHaveAttribute("aria-checked", "true");
  await shoot(page, { platform, phone, name: "keep" });

  await page.goto("/settings");
  const lock = copyText("app_lock.require_unlock_to_open_justus");
  await expect(page.getByRole("switch", { name: lock })).toBeChecked();
  const kidMode = page.getByRole("heading", { name: copyText("kid_mode.kid_mode"), exact: true });
  await kidMode.evaluate((heading, top) => {
    const card = heading.closest("section") ?? heading;
    card.style.scrollMarginTop = `${top}px`;
    card.scrollIntoView({ block: "start" });
  }, phone.top + 16);
  await shoot(page, { platform, phone, name: "settings" });

  await page.goto("/albums");
  await page.getByRole("button", { name: copyText("gallery.new_album"), exact: true }).click();
  await page.getByLabel(copyText("start_album.album_name")).fill("Beach week");
  await page.getByRole("radio", { name: copyText("originals.originals"), exact: true }).check();
  await shoot(page, { platform, phone, name: "originals" });
}

async function takeInvite(page: Page, options: AlbumOptions) {
  const { platform, album } = options;
  await page.goto(album);
  await openPeople(page);
  await openInviteSheet(page);
  await page.getByRole("button", { name: copyText("invite.show_qr_code") }).click();
  await expect(
    page.getByRole("img", { name: copyText("invite.qr_code_for_the_invite") }),
  ).toBeVisible();
  await shoot(page, { platform, phone: INVITE_PHONES[platform], name: "invite" });
}

test("the app pictures of the store images", async ({ browser, instances, instancePages }) => {
  test.setTimeout(600_000);
  await skipIntro(instancePages);
  for (const [at, { name, picture }] of PEOPLE.entries()) {
    await setName(instancePages[at], { name });
    await setPicture(instancePages[at], { file: picture });
  }

  const [sam, ...others] = instancePages;
  await startAlbum(sam, { name: ALBUM, holdsCopies: true });
  const album = new URL(sam.url()).pathname;
  const link = await copyInviteLink(sam);
  for (const other of others) {
    await askToJoin(other, { link });
    const name = copyText("album.accept_as_collaborator");
    await sam.getByRole("button", { name, exact: true }).click(ARRIVES);
    await expect(other).toHaveURL(/\/albums\/[^/]+$/, ARRIVES);
  }

  await sam.goto(album);
  for (const { file, by, isVideo } of ADDED) {
    const adder = instancePages[by];
    if (isVideo) await addVideo(adder, { file });
    else await adder.locator("input[type=file]").setInputFiles(photoPath(file), ARRIVES);
    await expectPicture(sam, { file });
  }

  for (const platform of ["ios", "android"] as const) {
    const { url } = instances[0];
    const page = await openPhone(browser, { phone: PHONES[platform], url });
    await takeAll(page, { platform, album });
    await page.context().close();
    const invitePage = await openPhone(browser, { phone: INVITE_PHONES[platform], url });
    await takeInvite(invitePage, { platform, album });
    await invitePage.context().close();
  }
});

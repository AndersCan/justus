import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Browser, Locator, Page } from "@playwright/test";
import { startAlbum } from "../album-pages.ts";
import { copyText } from "../copy.js";
import { expect, test } from "../hub/fixtures.ts";
import { askToJoin, copyInviteLink, setName, skipIntro } from "../p2p/steps.ts";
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
  /** The screen is dark, so the phone shows its status bar light on dark. */
  isDark?: boolean;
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
  const { platform, phone, name, isDark = false } = options;
  const { width, shown } = phone;
  const bar = readFileSync(path.join(import.meta.dirname, `status-bar-${platform}.png`));
  await page.evaluate(
    ({ barPng, filter }) => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      document.querySelector("[data-status-bar]")?.remove();
      const image = new Image();
      image.dataset.statusBar = "";
      image.src = `data:image/png;base64,${barPng}`;
      // Under a sheet's backdrop, which then dims it as on a phone.
      image.style.cssText =
        "position:fixed;inset:0 0 auto;width:100%;z-index:40;pointer-events:none";
      image.style.filter = filter;
      document.body.append(image);
      return image.decode();
    },
    { barPng: bar.toString("base64"), filter: isDark ? "invert(1) hue-rotate(180deg)" : "none" },
  );
  await expect
    .poll(() => page.evaluate(() => [...document.images].every((image) => image.complete)))
    .toBe(true);
  await page.screenshot({
    path: path.join(ROOT, "store-listing/captures", platform, `${name}.png`),
    clip: { x: 0, y: 0, width, height: shown },
    animations: "disabled",
  });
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

  await tile(page, { file: "happy-dog.jpg" }).click();
  await expect(page.getByRole("button", { name: copyText("lightbox.more_options") })).toBeVisible();
  await shoot(page, { platform, phone, name: "photo", isDark: true });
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
  }
});

import { createHash } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import type { Browser, Page } from "@playwright/test";
import { openPeople, startAlbum } from "../album-pages.ts";
import { copyText } from "../copy.js";
import { expect, test } from "../hub/fixtures.ts";
import { openInviteSheet } from "../invite-sheet.ts";
import { askToJoin, copyInviteLink, setName, skipIntro } from "../p2p/steps.ts";
import { actAsPhoneApp } from "../phone-app.ts";
import { stillVideo } from "./still-video.ts";

const ROOT = path.resolve(import.meta.dirname, "../..");
const ALBUM = "Summer 2026";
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

interface Folder {
  /** The fastlane folder the pictures are for. */
  folder: string;
  /** CSS pixels. The picture is width × scale by height × scale pixels. */
  width: number;
  height: number;
  scale: number;
}

const FOLDERS: Folder[] = [
  { folder: "sevenInchScreenshots", width: 612, height: 1088, scale: 1080 / 612 },
  { folder: "tenInchScreenshots", width: 1280, height: 720, scale: 1.5 },
  { folder: "chromebookScreenshots", width: 1536, height: 864, scale: 1.25 },
];

function photoPath(file: string): string {
  const store = path.join(ROOT, "assets/store-photos", file);
  return existsSync(store) ? store : path.join(ROOT, "assets/sample-photos", file);
}

interface SetPictureOptions {
  file: string;
}

async function setPicture(page: Page, options: SetPictureOptions) {
  await page.getByLabel(copyText("settings.add_picture")).setInputFiles(photoPath(options.file));
  const save = page.getByRole("button", { name: copyText("avatar_crop.save"), exact: true });
  await expect(
    page.getByRole("slider", { name: copyText("avatar_crop.zoom_label") }),
  ).toBeVisible();
  await save.last().click();
  await expect(page.locator("img.ui-avatar-lg")).toBeVisible();
}

interface FileOptions {
  /** Its name in assets/store-photos or assets/sample-photos. */
  file: string;
}

async function expectPicture(page: Page, options: FileOptions) {
  const picture = page.getByRole("button", { name: options.file }).locator("img");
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

interface ShootOptions {
  folder: Folder;
  /** The picture's file name, without .png. */
  name: string;
  /** The folder the pictures are written to. */
  out: string;
}

async function shoot(page: Page, options: ShootOptions) {
  const { folder, name, out } = options;
  const dir = path.join(out, folder.folder);
  mkdirSync(dir, { recursive: true });
  await page.screenshot({
    path: path.join(dir, `${name}.png`),
    clip: {
      x: 0,
      y: 0,
      width: folder.width,
      height: folder.height,
    },
    animations: "disabled",
  });
}

interface TakeFolderOptions {
  browser: Browser;
  url: string;
  /** The path of the album's page on Sam's phone. */
  album: string;
  folder: Folder;
  out: string;
}

/** Sam's device at one picture size, with App lock on, as openPhone does for the phone pictures. */
async function takeFolder(options: TakeFolderOptions) {
  const { browser, url, album, folder, out } = options;
  const { width, height, scale } = folder;
  const context = await browser.newContext({
    baseURL: url,
    viewport: { width, height },
    deviceScaleFactor: scale,
    hasTouch: true,
  });
  const page = await context.newPage();
  await skipIntro([page]);
  // A device on WiFi, with App lock on.
  await actAsPhoneApp(page, {
    "lock.status": () => ({ available: true, enabled: true }),
    "network.read": () => ({ mobileData: false }),
  });

  // Seen once, the photos lose their New mark.
  await page.goto(album);
  for (const { file } of ADDED) await expectPicture(page, { file });
  await page.goto("/albums");
  // A status line leaves an empty row above the photos until the page is opened again.
  await expect(async () => {
    await page.goto(album);
    for (const { file } of ADDED) await expectPicture(page, { file });
    await expect(page.locator("[data-photo-status]")).toHaveCount(0, { timeout: 1_000 });
  }).toPass(ARRIVES);
  await page.evaluate(() => {
    scrollTo(0, 0);
  });
  await shoot(page, { folder, name: "01_album", out });

  await openPeople(page);
  for (const { name } of PEOPLE) await expect(page.getByText(name).first()).toBeVisible();
  await openInviteSheet(page);
  await page.getByRole("button", { name: copyText("invite.show_qr_code") }).click();
  await expect(
    page.getByRole("img", { name: copyText("invite.qr_code_for_the_invite") }),
  ).toBeVisible();
  await shoot(page, { folder, name: "02_invite", out });

  await page.goto("/settings");
  const lock = copyText("app_lock.require_unlock_to_open_justus");
  const toggle = page.getByRole("switch", { name: lock });
  await expect(toggle).toBeChecked();
  // The top of the page when App lock fits below it, else App lock in the middle.
  await toggle.evaluate((element) => {
    const card = element.closest("section") ?? element;
    if (card.getBoundingClientRect().bottom > innerHeight - 60)
      card.scrollIntoView({ block: "center" });
  });
  await shoot(page, { folder, name: "03_settings", out });

  await context.close();
}

test("the tablet app pictures of the store images", async ({
  browser,
  instances,
  instancePages,
}) => {
  test.setTimeout(600_000);
  const out = path.join(ROOT, "apps/android/fastlane/metadata/android/en-US/images");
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
    if (isVideo) {
      await addVideo(adder, { file });
    } else {
      await adder.locator("input[type=file]").setInputFiles(photoPath(file), ARRIVES);
    }
    await expectPicture(sam, { file });
  }

  for (const folder of FOLDERS) {
    await takeFolder({ browser, url: instances[0].url, album, folder, out });
  }
});

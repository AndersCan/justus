import {
  type BrowserContext,
  expect,
  type JSHandle,
  type Locator,
  type Page,
  test,
} from "@playwright/test";
import { openViewerMenu, pickViewerItem, viewerItem } from "../album-pages.ts";
import { closeFrom } from "../closing-start.ts";
import type { Photo } from "../../packages/core/src/photos/types.ts";
import { copyText } from "../copy.ts";
import { actAsPhoneApp } from "../phone-app.ts";
import { spokenNames, spokenSheet } from "../spoken.ts";
import { clip, type MediaServer, startMediaServer } from "./media-server.ts";
import { changePhotosInList } from "./video-in-list.ts";

/** One of the photos the backend adds to a new album; the list says it is a video. */
const NAME = "peaks.jpg";
/** The other two photos the backend adds to a new album. */
const LAKE = "lake.jpg";
const SUNSET = "sunset.jpg";
const LENGTH = "0:20";
const SIZE = copyText("lightbox.video_size", { megabytes: "0.3" });

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

let media: MediaServer;

/** Another phone has the video, and it is connected. */
const onAnotherPhone: Partial<Photo> = {
  mine: false,
  holders: {
    kind: "inAlbum",
    here: false,
    previewHere: true,
    others: [{ key: "b", name: "Ben", connected: true }],
    quiet: [],
    unsure: [],
    waiting: [],
    previews: [],
    former: [],
    left: [],
  },
};

/** Another phone has the video, but it has left: the video waits with its poster and never starts. */
const onAPhoneThatLeft: Partial<Photo> = {
  mine: false,
  holders: {
    kind: "inAlbum",
    here: false,
    previewHere: true,
    others: [{ key: "b", name: "Ben", connected: false }],
    quiet: [],
    unsure: [],
    waiting: [],
    previews: [],
    former: [],
    left: [],
  },
};

/** This person's own video from an old phone that is off: it can be shared, and waits for a press on play. */
const waitingFromOldPhone: Partial<Photo> = { ...onAPhoneThatLeft, fromOldPhone: true };

/** A width and a height, in CSS pixels. */
interface Size {
  width: number;
  height: number;
}

/** The safe-area insets of a phone: a notch at each side, and a home bar below. */
interface Insets {
  left: number;
  right: number;
  bottom: number;
}

/** A phone's CDP session; the insets it sets last only while it stays open. */
type Phone = Awaited<ReturnType<BrowserContext["newCDPSession"]>>;

/** A photo to make a video, and where it is. The shape is what the viewer is told; the file stays the 16:9 clip. */
interface ClipOptions {
  name: string;
  where: Partial<Photo>;
  shape?: Size;
}

/** Makes each named photo in the album a video, and says where it is. */
async function showClips(page: Page, options: { clips: ClipOptions[] }): Promise<void> {
  const { durationMs, width, height, bytes } = clip;
  await changePhotosInList(page, {
    photos: options.clips.map(({ name, where, shape }) => ({
      name,
      change: {
        ...where,
        url: media.url,
        thumbUrl: media.posterUrl,
        size: bytes,
        video: {
          codec: "h264",
          durationMs,
          width: shape?.width ?? width,
          height: shape?.height ?? height,
          quality: "default",
        },
      },
    })),
  });
  await page.goto("/");
}

/** Makes the photo in the album a video, and says where it is. */
function showClip(page: Page, where: Partial<Photo>): Promise<void> {
  return showClips(page, { clips: [{ name: NAME, where }] });
}

test.beforeEach(async ({ page }) => {
  media = await startMediaServer();
  await showClip(page, onAnotherPhone);
});

test.afterEach(async () => {
  await media.close();
});

/** Which photo's tile: the one called `name`, peaks by default. */
interface TileOfOptions {
  name?: string;
}

function tileOf(page: Page, options: TileOfOptions = {}): Locator {
  const label = copyText("gallery.view_my_video", {
    name: options.name ?? NAME,
    length: LENGTH,
    date: "",
  });
  return page.getByLabel(label.trim());
}

function playButton(page: Page): Locator {
  const label = copyText("lightbox.play_video_data", { length: LENGTH, size: SIZE });
  return page.getByRole("button", { name: label, exact: true });
}

function closeButton(page: Page): Locator {
  return page.getByRole("button", { name: copyText("add_friend_sheet.close"), exact: true });
}

/** The element itself, which stays readable after the viewer drops it. */
function videoOn(page: Page): Promise<JSHandle<HTMLVideoElement>> {
  return page.locator("video").evaluateHandle((element: HTMLVideoElement) => element);
}

/** Opens the video, which another connected phone has, and waits until it starts by itself. */
async function playIt(page: Page): Promise<JSHandle<HTMLVideoElement>> {
  await tileOf(page).click();
  const video = await videoOn(page);
  await expect.poll(() => timeOf(video)).toBeGreaterThan(0.5);
  return video;
}

/** Presses play on the video open in the viewer, and waits until it runs. */
async function pressPlay(page: Page): Promise<JSHandle<HTMLVideoElement>> {
  await playButton(page).click();
  const video = await videoOn(page);
  await expect.poll(() => timeOf(video)).toBeGreaterThan(0.5);
  return video;
}

function timeOf(video: JSHandle<HTMLVideoElement>): Promise<number> {
  return video.evaluate((element) => element.currentTime);
}

function startOf(
  video: JSHandle<HTMLVideoElement>,
): Promise<{ isPlaying: boolean; muted: boolean }> {
  return video.evaluate(({ currentTime, muted }) => ({ isPlaying: currentTime > 0.5, muted }));
}

function isPaused(video: JSHandle<HTMLVideoElement>): Promise<boolean> {
  return video.evaluate((element) => element.paused);
}

/** Pauses, lets go of the file, and asks for nothing more. */
async function expectStopped(video: JSHandle<HTMLVideoElement>): Promise<void> {
  await expect.poll(() => isPaused(video)).toBe(true);
  const asked = media.starts.length;
  await video.evaluate(() => new Promise((resolve) => setTimeout(resolve, 1_000)));
  expect(media.starts).toHaveLength(asked);
}

interface FingerPath {
  from: { x: number; y: number };
  to: { x: number; y: number };
}

/** One finger down, along the path in steps; the returned function lifts it. */
async function drag(page: Page, path: FingerPath): Promise<() => Promise<void>> {
  const { from, to } = path;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] });
  for (let part = 0.25; part <= 1; part += 0.25) {
    const x = from.x + (to.x - from.x) * part;
    const y = from.y + (to.y - from.y) * part;
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y }] });
  }
  return async () => {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await cdp.detach();
  };
}

async function swipeLeft(page: Page, y: number): Promise<void> {
  const lift = await drag(page, { from: { x: 320, y }, to: { x: 80, y } });
  await lift();
}

async function swipeRight(page: Page, y: number): Promise<void> {
  const lift = await drag(page, { from: { x: 60, y }, to: { x: 300, y } });
  await lift();
}

/** How far left of its place the open picture is, once it is drawn. */
function pulledBy(page: Page): Promise<number> {
  return page
    .locator('[data-slide="0"]')
    .evaluate((slide) => Math.round(slide.getBoundingClientRect().x))
    .then((x) => 0 - x);
}

/** Opens the clip unplayed; the picture has grown out of its tile once this ends, and takes a finger. */
async function openIt(page: Page): Promise<void> {
  await tileOf(page).click();
  await expect(playButton(page)).toBeVisible();
  await expect(page.locator("html[data-vt-photo]")).toHaveCount(0);
}

interface Frame {
  middle: number;
  bottom: number;
}

async function frameOf(page: Page): Promise<Frame> {
  const box = await page.locator("[data-video-frame]").boundingBox();
  if (box === null) throw new Error("The video has no place on the page");
  return { middle: box.y + box.height / 2, bottom: box.y + box.height };
}

const PORTRAIT: Size = { width: 720, height: 1280 };
const WIDE: Size = { width: 1280, height: 720 };
const UPRIGHT: Size = { width: 390, height: 844 };
/** A phone on its side. */
const SIDE: Size = { width: 844, height: 390 };
const SIDE_INSETS: Insets = { left: 59, right: 59, bottom: 21 };
const NO_INSETS: Insets = { left: 0, right: 0, bottom: 0 };

/** A box on the page, as the page reports it. */
interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Where an element is on the page; the test fails if it has no place there. */
async function boxOf(locator: Locator): Promise<Box> {
  const box = await locator.boundingBox();
  if (box === null) throw new Error("The element has no place on the page");
  return box;
}

/** Whether two boxes share any of their area. */
function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/** The length to be within 2 px of. */
interface ExpectWithin2Options {
  expected: number;
}

/** Expects a length to be within 2 px of the expected one. */
function expectWithin2(actual: number, options: ExpectWithin2Options): void {
  expect(actual).toBeGreaterThanOrEqual(options.expected - 2);
  expect(actual).toBeLessThanOrEqual(options.expected + 2);
}

/** What the phone turns to: its session, the new size, and the insets it reports there. */
interface TurnPhoneOptions {
  phone: Phone;
  size: Size;
  insets: Insets;
}

/** Turns the phone to the given size, with the insets it reports at that size. */
async function turnPhone(page: Page, options: TurnPhoneOptions): Promise<void> {
  await page.setViewportSize(options.size);
  await options.phone.send("Emulation.setSafeAreaInsetsOverride", { insets: options.insets });
}

/** The box of the video element itself, as the screen draws it. */
function boxOfVideo(video: JSHandle<HTMLVideoElement>): Promise<Box> {
  return video.evaluate((element) => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return { x, y, width, height };
  });
}

/** Whether the element is still the one the page shows, and not a copy the viewer drew since. */
function isOnPage(video: JSHandle<HTMLVideoElement>): Promise<boolean> {
  return video.evaluate(
    (element) => element.isConnected && document.querySelector("video") === element,
  );
}

function isMuted(video: JSHandle<HTMLVideoElement>): Promise<boolean> {
  return video.evaluate((element) => element.muted);
}

/** Whether the picture, and not a bar, is what a finger meets at the middle of the bottom edge. */
function pictureAtBottomMiddle(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const met = document.elementFromPoint(innerWidth / 2, innerHeight - 1);
    return Boolean(met?.closest("[data-part=photo]"));
  });
}

/** Makes the clip the given shape, and plays it from the upright phone. */
async function playShape(page: Page, shape: Size): Promise<JSHandle<HTMLVideoElement>> {
  await showClips(page, { clips: [{ name: NAME, where: onAnotherPhone, shape }] });
  return playIt(page);
}

/** The clip's shape as the viewer is told it, and the box it should fill on its side. */
interface PlayingThroughTurnOptions {
  shape: Size;
  fit: Size;
}

/**
 * A video of the given shape plays upright, then the phone turns on its side with a notch. The same
 * element keeps playing with its sound, fills as much as fits, and Close and the steps lie clear of
 * it. Turned back, it is full width again, and one swipe moves on to the next photo.
 */
async function playingThroughTurn(page: Page, options: PlayingThroughTurnOptions): Promise<void> {
  const { shape, fit } = options;
  const phone = await page.context().newCDPSession(page);
  const video = await playShape(page, shape);
  const muted = await isMuted(video);
  const uprightTime = await timeOf(video);

  await turnPhone(page, { phone, size: SIDE, insets: SIDE_INSETS });
  await expect.poll(() => timeOf(video)).toBeGreaterThan(uprightTime);
  const sideTime = await timeOf(video);
  expect(await isPaused(video)).toBe(false);
  expect(await isOnPage(video)).toBe(true);
  expect(await isMuted(video)).toBe(muted);

  const box = await boxOfVideo(video);
  expectWithin2(box.width, { expected: fit.width });
  expectWithin2(box.height, { expected: fit.height });
  const viewer = viewerOf(page);
  const previous = viewer.getByRole("button", {
    name: copyText("lightbox.previous_photo"),
    exact: true,
  });
  const next = viewer.getByRole("button", { name: copyText("welcome.next"), exact: true });
  for (const control of [closeButton(page), previous, next]) {
    const at = await boxOf(control);
    expect(at.x).toBeGreaterThanOrEqual(SIDE_INSETS.left);
    expect(at.x + at.width).toBeLessThanOrEqual(SIDE.width - SIDE_INSETS.right);
    expect(overlaps(at, box)).toBe(false);
  }

  await turnPhone(page, { phone, size: UPRIGHT, insets: NO_INSETS });
  expectWithin2((await boxOfVideo(video)).width, { expected: UPRIGHT.width });
  await expect.poll(() => timeOf(video)).toBeGreaterThan(sideTime);
  expect(await isPaused(video)).toBe(false);
  expect(await isOnPage(video)).toBe(true);

  const { middle } = await frameOf(page);
  await swipeLeft(page, middle - 40);
  expect(await isOnPage(video)).toBe(false);
  await expect(viewerOf(page)).toHaveAccessibleName(new RegExp(SUNSET));
  await expectStopped(video);
}

/** The smallest phones the app is tested on, on their side: the first has no room for the steps. */
const SMALL_SIDES: Size[] = [
  { width: 568, height: 320 },
  { width: 667, height: 375 },
];

/** The phone's size on its side, and the video's shape. */
interface ButtonsBesideOptions {
  size: Size;
  shape: Size;
}

/**
 * The video is as large as the room between the two columns of buttons allows. Share, the menu, Close and,
 * where it shows, the next step are each a finger wide, clear of the unsafe areas, the video and each other.
 */
async function expectButtonsBeside(page: Page, options: ButtonsBesideOptions): Promise<void> {
  const { size, shape } = options;
  const video = await boxOf(page.locator("[data-video-frame]"));
  const room = size.width - SIDE_INSETS.left - SIDE_INSETS.right - 2 * 56;
  const scale = Math.min(room / shape.width, size.height / shape.height);
  expectWithin2(video.width, { expected: shape.width * scale });
  expectWithin2(video.height, { expected: shape.height * scale });

  const names = ["share_photos.share", "lightbox.more_options", "add_friend_sheet.close"];
  if (size.width >= 640) names.push("welcome.next");
  const boxes = [video];
  for (const name of names) {
    const button = viewerOf(page).getByRole("button", { name: copyText(name), exact: true });
    await expect(button).toBeInViewport({ ratio: 1 });
    const box = await boxOf(button);
    expect(Math.min(box.width, box.height), name).toBeGreaterThanOrEqual(44);
    expect(box.x + box.width, name).toBeLessThanOrEqual(size.width - SIDE_INSETS.right);
    expect(box.y + box.height, name).toBeLessThanOrEqual(size.height - SIDE_INSETS.bottom);
    expect(
      boxes.some((other) => overlaps(other, box)),
      name,
    ).toBe(false);
    boxes.push(box);
  }
}

/** Opens the menu: Details, Copy to another album and Delete are on the screen. Closes it again. */
async function expectMenuOnScreen(page: Page): Promise<void> {
  await openViewerMenu(page);
  for (const id of ["lightbox.details", "copy_photos.one_photo", "lightbox.delete_2"] as const) {
    await expect(viewerItem(page, { id })).toBeInViewport({ ratio: 1 });
  }
  await page.keyboard.press("Escape");
}

test("closing shrinks the video itself, without the black around it", async ({ page }) => {
  await showClip(page, onAPhoneThatLeft);
  await openIt(page);
  const start = await closeFrom(page);
  expect(start.width / start.height).toBeCloseTo(clip.width / clip.height, 1);
  expect(start.tileCopy).toBe("none");
});

test("the tile and the poster say how long and how large it is, and nothing is fetched before play", async ({
  page,
}) => {
  await showClip(page, onAPhoneThatLeft);
  await expect(tileOf(page)).toContainText(LENGTH);
  await tileOf(page).click();
  await expect(playButton(page)).toBeVisible();
  // Another phone has the video, so play names the data it uses.
  const viewer = page.getByRole("dialog", { name: NAME });
  const uses = copyText("lightbox.video_uses_data", { length: LENGTH, size: SIZE });
  await expect(viewer.getByText(uses, { exact: true })).toBeVisible();
  await pickViewerItem(page, { id: "lightbox.details" });
  const details = page.getByRole("dialog", { name: copyText("lightbox.details") });
  await expect(details.getByText(SIZE)).toBeVisible();
  await details.getByRole("button", { name: copyText("photo_holders.close") }).click();
  await expect(details).toHaveCount(0);
  await page.waitForTimeout(1_000);
  expect(media.starts).toEqual([]);
});

test("a video on another connected phone starts by itself without sound, and a swipe away stops it", async ({
  page,
}) => {
  await tileOf(page).click();
  const video = await videoOn(page);
  await expect.poll(() => startOf(video)).toEqual({ isPlaying: true, muted: true });
  const { middle } = await frameOf(page);
  await swipeLeft(page, middle - 40);
  await expect(closeButton(page)).toBeVisible();
  await expectStopped(video);
});

test("a video on this phone starts by itself without sound, the speaker turns it on, and closing stops it", async ({
  page,
}) => {
  await showClip(page, { mine: true });
  await tileOf(page).click();
  const video = await videoOn(page);
  await expect.poll(() => startOf(video)).toEqual({ isPlaying: true, muted: true });
  await page.getByRole("button", { name: copyText("lightbox.unmute") }).click();
  await expect.poll(() => startOf(video)).toEqual({ isPlaying: true, muted: false });
  await closeButton(page).click();
  await expectStopped(video);
  // The choice is for every video: opened again, it starts with sound.
  await tileOf(page).click();
  const again = await videoOn(page);
  await expect.poll(() => startOf(again)).toEqual({ isPlaying: true, muted: false });
  await closeButton(page).click();
  await expectStopped(again);
});

test("a press on play plays it with its sound, and it seeks", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await tileOf(page).click();
  const video = await pressPlay(page);
  const sound = await video.evaluate((element) => ({
    isMuted: element.muted,
    volume: element.volume,
    decoded: Reflect.get(element, "webkitAudioDecodedByteCount") > 0,
  }));
  expect(sound).toEqual({ isMuted: false, volume: 1, decoded: true });

  await video.evaluate((element) => {
    element.currentTime = 15;
  });
  await expect.poll(() => timeOf(video)).toBeGreaterThan(15.5);
  expect(await isPaused(video)).toBe(false);
});

test("a sound choice holds for the next video, and a silence kept through a restart holds too", async ({
  page,
}) => {
  await showClips(page, {
    clips: [
      { name: NAME, where: { mine: true } },
      { name: LAKE, where: onAnotherPhone },
      { name: SUNSET, where: { mine: true } },
    ],
  });
  // On this phone a video starts by itself without sound: the speaker turns it on.
  await tileOf(page).click();
  const first = await videoOn(page);
  await expect.poll(() => startOf(first)).toEqual({ isPlaying: true, muted: true });
  await page.getByRole("button", { name: copyText("lightbox.unmute") }).click();
  await expect.poll(() => startOf(first)).toEqual({ isPlaying: true, muted: false });
  const { middle } = await frameOf(page);
  await swipeLeft(page, middle - 40);
  // The sunset, on this phone, starts by itself with the sound chosen for the first.
  // The sunset's fetch is counted by expectStopped, so only the first's pause is checked here.
  await expect.poll(() => isPaused(first)).toBe(true);
  const second = await videoOn(page);
  await expect.poll(() => startOf(second)).toEqual({ isPlaying: true, muted: false });

  // Muted in its own controls, as the native ones do; the choice is kept across a restart.
  await second.evaluate((element) => {
    element.muted = true;
  });
  await expect.poll(() => startOf(second)).toEqual({ isPlaying: true, muted: true });
  await page.reload();

  // The lake is on another connected phone: it starts by itself, and the saved silence keeps it muted, with no press.
  await tileOf(page, { name: LAKE }).click();
  const third = await videoOn(page);
  await expect.poll(() => startOf(third)).toEqual({ isPlaying: true, muted: true });
  await expect(page.getByRole("button", { name: copyText("lightbox.unmute") })).toBeVisible();
});

test("a swipe that starts on the playing video goes to the next photo and stops it", async ({
  page,
}) => {
  const video = await playIt(page);
  const { middle } = await frameOf(page);
  await swipeLeft(page, middle - 40);
  await expect(page.locator("video")).toHaveCount(0);
  await expect(closeButton(page)).toBeVisible();
  await expectStopped(video);
});

test("the picture follows the finger with the next one beside it, and glides to its place", async ({
  page,
}) => {
  await playIt(page);
  const { middle } = await frameOf(page);
  const y = middle - 40;
  const lift = await drag(page, { from: { x: 320, y }, to: { x: 120, y } });
  // The first 10 px tell a drag from a tap, and the picture does not make up for them.
  expect(await pulledBy(page)).toBe(190);
  const next = await page.locator('[data-slide="1"]').boundingBox();
  // The next one lies 16 px beside it, on the screen already.
  expect(next?.x).toBe(390 + 16 - 190);
  // Records where the next one is in every frame after the finger lets go.
  const glide = page.evaluate(async () => {
    const places: number[] = [];
    while (document.querySelector("video") !== null) await new Promise(requestAnimationFrame);
    while (places.at(-1) !== 0) {
      const slide = document.querySelector('[data-slide="0"]');
      places.push(slide?.getBoundingClientRect().x ?? 0);
      await new Promise(requestAnimationFrame);
    }
    return places;
  });
  await lift();
  const places = await glide;
  const isOnlyCloser = places.every((place, index) => index === 0 || place <= places[index - 1]);
  expect({ isGliding: places.length > 3, isOnlyCloser }).toEqual({
    isGliding: true,
    isOnlyCloser: true,
  });
});

test("a swipe that starts while the picture still glides takes it up where it is", async ({
  page,
}) => {
  await showClip(page, onAPhoneThatLeft);
  await openIt(page);
  // Slow enough to be sure that the second finger comes during the glide.
  await page.addStyleTag({ content: ":root { --duration-normal: 5s !important; }" });
  const { middle } = await frameOf(page);
  const y = middle - 60;
  await swipeLeft(page, y);
  await expect(page.locator("video")).toHaveCount(0);
  const before = await pulledBy(page);
  const lift = await drag(page, { from: { x: 200, y }, to: { x: 280, y } });
  const taken = await pulledBy(page);
  await lift();
  // It was well to the right of its place, and the finger took it further there.
  expect({ isGliding: before < -80, isTakenUp: taken < before }).toEqual({
    isGliding: true,
    isTakenUp: true,
  });
});

test("a swipe goes on when what it started on leaves the page", async ({ page }) => {
  await showClip(page, onAPhoneThatLeft);
  await openIt(page);
  const button = await playButton(page).boundingBox();
  if (button === null) throw new Error("The play button has no place on the page");
  const from = { x: button.x + button.width / 2, y: button.y + button.height / 2 };
  const lift = await drag(page, { from, to: { x: 40, y: from.y } });
  await playButton(page).evaluate((play: HTMLElement) => play.click());
  await expect(playButton(page)).toHaveCount(0);
  await lift();
  await expect(page.locator("video")).toHaveCount(0);
  await expect(page.locator("[data-dragged]")).toHaveCount(0);
  await expect.poll(() => pulledBy(page)).toBe(0);
});

test("a finger on the video's own controls moves the scrubber, not the picture", async ({
  page,
}) => {
  const video = await playIt(page);
  const { bottom } = await frameOf(page);
  const before = await timeOf(video);
  // Chrome's scrubber lies along the foot of the video.
  await swipeRight(page, bottom - 18);
  await expect(page.locator("video")).toHaveCount(1);
  expect(await pulledBy(page)).toBe(0);
  await expect.poll(() => timeOf(video)).toBeGreaterThan(before + 3);
});

test("a drag down takes the picture along and closes it", async ({ page }) => {
  await showClip(page, onAPhoneThatLeft);
  await openIt(page);
  const lift = await drag(page, { from: { x: 60, y: 300 }, to: { x: 60, y: 560 } });
  const slide = await page.locator('[data-slide="0"]').boundingBox();
  expect(slide?.y).toBe(250);
  await lift();
  await expect(page.locator("[data-lightbox]")).toHaveCount(0);
});

test("a tap beside the play button hides the bars, and another brings them back", async ({
  page,
}) => {
  await showClip(page, onAPhoneThatLeft);
  await openIt(page);
  const { middle } = await frameOf(page);
  await page.touchscreen.tap(60, middle);
  await expect(closeButton(page)).toBeHidden();
  await expect(playButton(page)).toBeVisible();
  await page.touchscreen.tap(60, middle);
  await expect(closeButton(page)).toBeVisible();
});

test("closing the viewer stops it", async ({ page }) => {
  const video = await playIt(page);
  await closeButton(page).click();
  await expect(page.locator("video")).toHaveCount(0);
  await expectStopped(video);
});

test("leaving the page pauses it at its place", async ({ page }) => {
  const video = await playIt(page);
  // Chrome without a window never hides a page, so the page is told that it is hidden.
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect.poll(() => isPaused(video)).toBe(true);
  expect(await timeOf(video)).toBeGreaterThan(0.5);
});

test("when the video stops coming it says so, and goes on by itself from the same place", async ({
  page,
}) => {
  const video = await playIt(page);
  media.goAway();
  // The phone that has it still counts as connected, so the viewer does not wait for one.
  await expect(page.getByText(copyText("lightbox.video_slow"))).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(copyText("lightbox.video_waiting"))).toHaveCount(0);
  const place = await timeOf(video);
  expect(place).toBeGreaterThan(0.5);

  media.comeBack();
  await expect.poll(() => timeOf(video), { timeout: 40_000 }).toBeGreaterThan(place + 0.5);
  await expect(page.getByText(copyText("lightbox.video_slow"))).toHaveCount(0);
  expect(await isPaused(video)).toBe(false);
  // Started again from the beginning, it would need as long as before to pass the place.
  expect(await timeOf(video)).toBeLessThan(place + 5);
});

test("without space for the video it says so and stops, and play works once there is room", async ({
  page,
}) => {
  media.fillUp();
  // Opening starts the fetch by itself, and the space runs out before any press.
  await tileOf(page).click();
  const message = page.getByText(copyText("lightbox.video_no_space"));
  await expect(message).toBeVisible();
  await expect(page.locator("[data-spinner]")).toHaveCount(0);
  const asked = media.starts.length;
  await page.waitForTimeout(3_000);
  expect(media.starts).toHaveLength(asked);

  media.comeBack();
  await playButton(page).click();
  const video = await videoOn(page);
  await expect.poll(() => timeOf(video)).toBeGreaterThan(0.5);
  await expect(message).toHaveCount(0);
});

test("when the space runs out halfway it says so and stops, and goes on from the same place", async ({
  page,
}) => {
  const video = await playIt(page);
  media.fillUp();
  const message = page.getByText(copyText("lightbox.video_no_space"));
  await expect(message).toBeVisible({ timeout: 30_000 });
  const place = await timeOf(video);
  const asked = media.starts.length;
  await page.waitForTimeout(3_000);
  await expect(message).toBeVisible();
  expect(media.starts).toHaveLength(asked);

  media.comeBack();
  await playButton(page).click();
  await expect.poll(() => timeOf(video)).toBeGreaterThan(place + 0.5);
  await expect(message).toHaveCount(0);
});

test("the keyboard alone opens, plays, pauses, seeks and closes it", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await tileOf(page).focus();
  await page.keyboard.press("Enter");
  await expect(closeButton(page)).toBeFocused();

  for (let presses = 0; presses < 10; presses++) {
    if (await playButton(page).evaluate((button) => button === document.activeElement)) break;
    await page.keyboard.press("Tab");
  }
  await expect(playButton(page)).toBeFocused();
  await page.keyboard.press("Enter");
  const video = await videoOn(page);
  await expect(page.locator("video")).toBeFocused();
  await expect.poll(() => timeOf(video)).toBeGreaterThan(0.5);

  await page.keyboard.press("Space");
  await expect.poll(() => isPaused(video)).toBe(true);
  const place = await timeOf(video);
  // Chrome steps a hundredth of the video, 0.2 seconds, for each press.
  for (let presses = 0; presses < 10; presses++) await page.keyboard.press("ArrowRight");
  await expect.poll(() => timeOf(video)).toBeGreaterThan(place + 1);
  await expect(page.locator("video")).toHaveCount(1);

  await page.keyboard.press("Escape");
  await expect(page.locator("video")).toHaveCount(0);
  await expect(tileOf(page)).toBeFocused();
});

test("a screen reader hears a name for every button and for the video", async ({ page }) => {
  await showClip(page, onAPhoneThatLeft);
  await tileOf(page).click();
  await expect(playButton(page)).toBeVisible();
  const before = await spokenNames(page, "button");
  expect(before).toContain(copyText("lightbox.play_video_data", { length: LENGTH, size: SIZE }));
  expect(before).not.toContain("");
  expect(await spokenNames(page, "video")).toEqual([]);

  // A press needs a phone that has the video: Ben's is back, and less motion keeps it from starting by itself.
  await showClip(page, onAnotherPhone);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await tileOf(page).click();
  await expect(playButton(page)).toBeVisible();
  await playButton(page).click();
  await expect(page.locator("video")).toBeFocused();
  // Until the file is asked for, Chrome names any video "Unable to play media".
  const named = [expect.stringContaining(LENGTH)];
  await expect.poll(() => spokenNames(page, "video")).toEqual(named);
});

/** The open photo or video: the only dialog named after a file. */
function viewerOf(page: Page): Locator {
  return page.getByRole("dialog", { name: /\.(?:jpg|png)$/ });
}

/** Opens the album from the list of albums, so Back has a page to leave for. */
async function openFromAlbums(page: Page): Promise<string> {
  await page.goto("/albums");
  const albums = page.getByRole("list", { name: copyText("gallery.albums") });
  await albums.getByRole("link").first().click();
  await expect(tileOf(page)).toBeVisible();
  return page.url();
}

test("Back closes a playing video and leaves its album as it was, a second Back leaves the album", async ({
  page,
}) => {
  const album = await openFromAlbums(page);
  const video = await playIt(page);

  await page.goBack();
  await expect(viewerOf(page)).toHaveCount(0);
  await expectStopped(video);
  expect(page.url()).toBe(album);
  await expect(tileOf(page)).toBeFocused();

  await page.goBack();
  await expect(page).toHaveURL(/\/albums$/);
});

test("Back closes a photo's sheet, then the photo; a photo closed by hand leaves nothing to go back through", async ({
  page,
}) => {
  const album = await openFromAlbums(page);
  const viewer = viewerOf(page);
  const photo = page.locator("[data-photo-tile]").last();
  await photo.click();
  await expect(viewer).toHaveCount(1);
  await pickViewerItem(page, { id: "lightbox.delete_2" });
  await expect(page.getByRole("dialog", { name: /^Delete/ })).toBeVisible();

  await page.goBack();
  await expect(page.getByRole("dialog", { name: /^Delete/ })).toHaveCount(0);
  await expect(viewer).toHaveCount(1);
  await page.goBack();
  await expect(viewer).toHaveCount(0);
  expect(page.url()).toBe(album);

  await photo.click();
  await closeButton(page).click();
  await expect(viewer).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(/\/albums$/);
});

test("Back after a reload with a video open leaves the album at once", async ({ page }) => {
  await showClip(page, onAPhoneThatLeft);
  await openFromAlbums(page);
  await tileOf(page).click();
  await expect(playButton(page)).toBeVisible();
  await page.reload();
  await expect(tileOf(page)).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/albums$/);
});

test("Back in full screen leaves the video and full screen, not the album", async ({ page }) => {
  const album = await openFromAlbums(page);
  const video = await playIt(page);
  await video.evaluate((element) => element.requestFullscreen());
  await page.goBack();
  await expect(viewerOf(page)).toHaveCount(0);
  expect(await page.evaluate(() => document.fullscreenElement)).toBeNull();
  expect(page.url()).toBe(album);
});

test("Back after stepping keeps the grid where it is, with the last photo's tile in view", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 320 });
  await openFromAlbums(page);
  const tiles = page.locator("[data-photo-tile]");
  await tiles.first().click();
  await expect(viewerOf(page)).toHaveCount(1);
  for (let step = 1; step < (await tiles.count()); step += 1) {
    await page.keyboard.press("ArrowRight");
  }
  await page.goBack();
  await expect(viewerOf(page)).toHaveCount(0);
  await expect(tiles.last()).toBeFocused();
  // Chrome puts the scroll back a moment after Back.
  await page.evaluate(
    () => new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn))),
  );
  await expect(tiles.last()).toBeInViewport();
});

test.describe("on a phone screen", () => {
  test.use({ isMobile: true });

  test("the steps are out of sight and out of the finger's way, and a keyboard and a screen reader reach them", async ({
    page,
  }) => {
    await showClip(page, onAPhoneThatLeft);
    await openIt(page);
    const viewer = viewerOf(page);
    const previous = viewer.getByRole("button", {
      name: copyText("lightbox.previous_photo"),
      exact: true,
    });
    const next = viewer.getByRole("button", { name: copyText("welcome.next"), exact: true });
    /** The sizes on the screen, and whether a finger on the place of each meets the picture. */
    async function stepsOnScreen() {
      const steps = [previous, next].map((step) =>
        step.evaluate((button) => {
          const box = button.closest("[data-part]")?.getBoundingClientRect() ?? new DOMRect();
          const isLeft = box.x < innerWidth / 2;
          const met = document.elementFromPoint(isLeft ? 30 : innerWidth - 30, innerHeight / 2);
          const isPictureMet = met?.closest("[data-part=photo]") !== null;
          return { width: box.width, isPictureMet };
        }),
      );
      return Promise.all(steps);
    }
    const outOfSight = { width: 1, isPictureMet: true };
    await expect(page.locator("[data-play-video]")).toBeVisible();
    expect(await stepsOnScreen()).toEqual([outOfSight, outOfSight]);

    await expect(closeButton(page)).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(previous).toBeFocused();
    expect((await previous.boundingBox())?.width).toBeGreaterThanOrEqual(44);
    await expect(previous).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Tab");
    await expect(next).toBeFocused();
    await expect(next).toBeInViewport({ ratio: 1 });
    expect(await stepsOnScreen()).toMatchObject([outOfSight, { isPictureMet: false }]);

    // On from the video, and back from the photo to the video.
    await page.keyboard.press("Enter");
    await expect(page.locator("video")).toHaveCount(0);
    await expect(next).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(previous).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("video")).toHaveCount(1);
  });

  test("turned on its side, a wide video gets larger, and Close and the steps stay beside it", async ({
    page,
  }) => {
    await tileOf(page).click();
    const video = page.locator("video");
    const upright = await video.boundingBox();
    expect(upright?.width).toBe(390);
    // Another connected phone has it, so it starts by itself, muted: no press.
    await expect.poll(async () => timeOf(await videoOn(page))).toBeGreaterThan(0.2);

    await page.setViewportSize({ width: 844, height: 390 });
    // The clip is 16:9: as high as the screen it is 693 px wide.
    await expect.poll(async () => (await video.boundingBox())?.width).toBeGreaterThan(690);
    const next = page.getByRole("button", { name: copyText("welcome.next") });
    await expect(next).toBeInViewport({ ratio: 1 });
    expect((await next.boundingBox())?.y).toBeCloseTo(175, -1);
    const close = closeButton(page);
    await expect(close).toBeInViewport({ ratio: 1 });
    // An Android phone keeps its status bar on its side: the video and its speaker button begin below it.
    const phone = await page.context().newCDPSession(page);
    await phone.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 24 } });
    await expect.poll(async () => (await video.boundingBox())?.y).toBeGreaterThanOrEqual(24);
    // Close comes after the video's own controls, however many of those the browser has.
    await expect(async () => {
      await page.keyboard.press("Tab");
      await expect(close).toBeFocused({ timeout: 100 });
    }).toPass();
    await page.keyboard.press("Enter");
    await expect(video).toHaveCount(0);
  });

  test("a portrait video goes on playing while the phone turns to its side and back, and fits both ways", async ({
    page,
  }) => {
    // 9:16, as high as the screen.
    await playingThroughTurn(page, { shape: PORTRAIT, fit: { width: 219, height: 390 } });
  });

  test("a wide video goes on playing while the phone turns to its side and back, and fits both ways", async ({
    page,
  }) => {
    // 16:9, as wide as the room between Close and the steps.
    await playingThroughTurn(page, { shape: WIDE, fit: { width: 614, height: 345 } });
  });

  for (const [shapeName, shape] of Object.entries({ wide: WIDE, portrait: PORTRAIT })) {
    test(`on a small phone on its side, Share and the menu lie beside a ${shapeName} video before and while it plays`, async ({
      page,
    }) => {
      await actAsPhoneApp(page, {});
      const phone = await page.context().newCDPSession(page);
      for (const size of SMALL_SIDES) {
        await turnPhone(page, { phone, size, insets: SIDE_INSETS });
        await showClips(page, { clips: [{ name: NAME, where: waitingFromOldPhone, shape }] });
        await openIt(page);
        await expectButtonsBeside(page, { size, shape });

        await showClips(page, { clips: [{ name: NAME, where: { mine: true }, shape }] });
        await playIt(page);
        await expectButtonsBeside(page, { size, shape });
        await expectMenuOnScreen(page);
      }
    });
  }

  test("on a phone on its side a video stays above the bar while its file is made ready", async ({
    page,
  }) => {
    const phone = await page.context().newCDPSession(page);
    await turnPhone(page, { phone, size: SIDE, insets: SIDE_INSETS });
    await playIt(page);
    // As in the photo's test below: a button put in by hand where Cancel would be.
    await page.locator("[data-lightbox] [data-viewer-share]").evaluate((share) => {
      share.append(document.createElement("button"));
    });
    const bar = await boxOf(page.locator("[data-lightbox] [data-part=info]"));
    expect(bar.width).toBe(SIDE.width);
    expect(overlaps(bar, await boxOf(page.locator("video")))).toBe(false);
  });

  test("on a phone on its side the bar leaves the middle of a photo free, and its ends clear of the camera", async ({
    page,
  }) => {
    const phone = await page.context().newCDPSession(page);
    await turnPhone(page, { phone, size: SIDE, insets: SIDE_INSETS });
    await page.getByRole("button", { name: new RegExp(SUNSET) }).click();
    const more = page.getByRole("button", { name: copyText("lightbox.more_options") });
    await expect(more).toBeInViewport({ ratio: 1 });
    await expect.poll(() => pictureAtBottomMiddle(page)).toBe(true);
    const { x, width } = await boxOf(more);
    expect(x + width).toBeLessThanOrEqual(SIDE.width - SIDE_INSETS.right);
    const adder = await boxOf(page.locator("[data-viewer-facts] > :first-child"));
    expect(adder.x).toBeGreaterThanOrEqual(SIDE_INSETS.left);

    /**
     * No real share runs in this test, so a button is put in by hand where viewerBar
     * renders Cancel while a file is made ready. The info bar must then keep its background.
     */
    const background = await page.evaluate(() => {
      const share = document.querySelector("[data-lightbox] [data-viewer-share]");
      if (!share) throw new Error("the viewer has no share bar");
      share.append(document.createElement("button"));
      const info = share.closest("[data-part=info]");
      return info ? getComputedStyle(info).backgroundColor : "";
    });
    expect(background).not.toBe("rgba(0, 0, 0, 0)");
    await expect.poll(() => pictureAtBottomMiddle(page)).toBe(false);
  });
});

/** Last: the photo is gone from the album after it. */
test("Delete in the viewer stops the video and takes it out of the album", async ({ page }) => {
  const tiles = page.locator("figure");
  await expect(tileOf(page)).toBeVisible();
  const count = await tiles.count();
  const video = await playIt(page);

  await pickViewerItem(page, { id: "lightbox.delete_2" });
  const title = copyText("lightbox.delete", { name: NAME });
  await expect(page.getByRole("dialog", { name: title })).toBeVisible();
  expect((await spokenSheet(page)).name).toBe(title);
  await page
    .locator("wa-dialog[open]", { hasText: title })
    .getByRole("button", { name: copyText("lightbox.delete_2"), exact: true })
    .click();

  await expect(page.locator("video")).toHaveCount(0);
  await expectStopped(video);
  await expect(tiles).toHaveCount(count - 1);

  // The album is told when the time to undo is over.
  await expect(page.getByRole("button", { name: copyText("albums.undo") })).toHaveCount(0, {
    timeout: 15_000,
  });
  await page.reload();
  await expect(tiles).toHaveCount(count - 1);
  await expect(tileOf(page)).toHaveCount(0);
});

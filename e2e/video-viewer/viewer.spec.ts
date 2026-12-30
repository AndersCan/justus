import { expect, type JSHandle, type Locator, type Page, test } from "@playwright/test";
import { pickViewerItem } from "../album-pages.ts";
import { closeFrom } from "../closing-start.ts";
import type { Photo } from "../../packages/core/src/photos/types.ts";
import { copyText } from "../copy.ts";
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

/** A photo to make a video, and where it is. */
interface ClipOptions {
  name: string;
  where: Partial<Photo>;
}

/** Makes each named photo in the album a video, and says where it is. */
async function showClips(page: Page, options: { clips: ClipOptions[] }): Promise<void> {
  const { durationMs, width, height, bytes } = clip;
  await changePhotosInList(page, {
    photos: options.clips.map(({ name, where }) => ({
      name,
      change: {
        ...where,
        url: media.url,
        thumbUrl: media.posterUrl,
        size: bytes,
        video: { codec: "h264", durationMs, width, height, quality: "default" },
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

test("a video on another connected phone starts by itself without sound, and a swipe away stops its fetch", async ({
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
    const details = page.getByRole("button", { name: copyText("lightbox.more_options") });
    const upright = await video.boundingBox();
    expect(upright?.width).toBe(390);
    await expect(details).toBeVisible();
    // Another connected phone has it, so it starts by itself, muted: no press.
    await expect.poll(async () => timeOf(await videoOn(page))).toBeGreaterThan(0.2);

    await page.setViewportSize({ width: 844, height: 390 });
    // The clip is 16:9: as high as the screen it is 693 px wide.
    await expect.poll(async () => (await video.boundingBox())?.width).toBeGreaterThan(690);
    await expect(details).toBeHidden();
    const next = page.getByRole("button", { name: copyText("welcome.next") });
    await expect(next).toBeInViewport({ ratio: 1 });
    expect((await next.boundingBox())?.y).toBeCloseTo(175, -1);
    const close = closeButton(page);
    await expect(close).toBeInViewport({ ratio: 1 });
    // The camera notch of an iPhone lies at the side now: Close moves clear of it.
    const phone = await page.context().newCDPSession(page);
    await phone.send("Emulation.setSafeAreaInsetsOverride", { insets: { left: 47 } });
    await expect.poll(async () => (await close.boundingBox())?.x).toBeGreaterThanOrEqual(47);
    // Close comes after the video's own controls, however many of those the browser has.
    await expect(async () => {
      await page.keyboard.press("Tab");
      await expect(close).toBeFocused({ timeout: 100 });
    }).toPass();
    await page.keyboard.press("Enter");
    await expect(video).toHaveCount(0);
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

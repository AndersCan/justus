import { expect, type Page, test } from "@playwright/test";
import { openAlbum, pickPhotos, pngOf, runColour } from "./add-photos.js";
import { copyText } from "./copy.js";

/**
 * A phone turned on its side and back, in a long album: the first photo wholly
 * on screen stays on screen, and turning back returns to the same place.
 */

test.use({ viewport: { width: 390, height: 844 } });

const LONG_ALBUM = 72;

interface View {
  scrollY: number;
  /** The photos wholly on screen, in page order. */
  photos: string[];
}

function view(page: Page) {
  return page.evaluate((): View => {
    const photos: string[] = [];
    for (const tile of document.querySelectorAll<HTMLElement>("[data-photo-tile]")) {
      const box = tile.getBoundingClientRect();
      if (box.top < 0 || box.bottom > window.innerHeight) continue;
      photos.push(tile.dataset.photoTile ?? "");
    }
    return { scrollY: window.scrollY, photos };
  });
}

async function turnOnItsSide(page: Page) {
  await page.setViewportSize({ width: 844, height: 390 });
}

async function turnBack(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
}

interface Turning {
  page: Page;
  photo: string;
}

/** Turns the phone and back: the photo is on screen in between, and the page ends where it was. */
async function expectPlaceKept(options: Turning) {
  const { page, photo } = options;
  const before = await view(page);
  await turnOnItsSide(page);
  await expect.poll(async () => (await view(page)).photos).toContain(photo);
  await turnBack(page);
  await expect.poll(() => view(page)).toEqual(before);
}

function tiles(page: Page) {
  return page.getByRole("button", { name: /^View / });
}

/** Scrolls to where the album on its side, being shorter, already ends. */
async function scrollFarDown(page: Page) {
  await page.evaluate(() => {
    const end = document.documentElement.scrollHeight - window.innerHeight;
    window.scrollTo(0, end * 0.7);
    return new Promise<void>((done) => requestAnimationFrame(() => done()));
  });
}

function png(index: number) {
  return {
    name: `long-${index}.png`,
    mimeType: "image/png",
    buffer: pngOf(...runColour(index + 200)),
  };
}

/** Opens the album and makes sure it is long: 72 photos added in one pick, once per worklet. */
async function openLongAlbum(page: Page) {
  await openAlbum(page);
  if ((await tiles(page).count()) < LONG_ALBUM) {
    await pickPhotos(
      page,
      Array.from({ length: LONG_ALBUM }, (_, index) => png(index)),
    );
  }
  let last = -1;
  await expect
    .poll(
      async () => {
        const now = await tiles(page).count();
        const stable = now === last;
        last = now;
        return stable && now >= LONG_ALBUM;
      },
      { timeout: 120_000 },
    )
    .toBe(true);
}

test("a long album turned on its side and back is where it was", async ({ page }) => {
  await openLongAlbum(page);
  await scrollFarDown(page);
  const [first] = (await view(page)).photos;
  await expectPlaceKept({ page, photo: first });
});

test("the Photos tab turned on its side and back is where it was", async ({ page }) => {
  await openLongAlbum(page);
  await page.goto("/");
  await page
    .getByRole("navigation", { name: copyText("gallery.show_photos") })
    .getByRole("link", { name: copyText("gallery.all"), exact: true })
    .click();
  await expect
    .poll(() => tiles(page).count(), { timeout: 60_000 })
    .toBeGreaterThanOrEqual(LONG_ALBUM);
  await scrollFarDown(page);
  const [first] = (await view(page)).photos;
  await expectPlaceKept({ page, photo: first });
});

test("a page at the top stays at the top through a turn and back", async ({ page }) => {
  await openLongAlbum(page);
  await page.evaluate(() => window.scrollTo(0, 0));
  const before = await view(page);
  expect(before.scrollY).toBe(0);

  await turnOnItsSide(page);
  await expect.poll(async () => (await view(page)).photos).not.toEqual(before.photos);
  expect((await view(page)).scrollY).toBe(0);
  await turnBack(page);
  await expect.poll(() => view(page)).toEqual(before);
});

test("a photo open while the phone turns is on screen once closed", async ({ page }) => {
  await openLongAlbum(page);
  const middle = tiles(page).nth(LONG_ALBUM / 2);
  await middle.click();
  await expect(page.getByRole("dialog")).toBeVisible({ timeout: 20_000 });
  const photo = (await middle.getAttribute("data-photo-tile")) ?? "";
  await expectPlaceKept({ page, photo });

  await turnOnItsSide(page);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect((await view(page)).photos).toContain(photo);
});

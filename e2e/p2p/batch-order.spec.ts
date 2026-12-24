/**
 * Two real bare instances: Ada adds 6 photos to Ben's open album; both phones list them in her
 * order, and Ben's album says they are new. The second test: Ben's photo holds still as 60 land.
 *   pnpm test:e2e-p2p e2e/p2p/batch-order.spec.ts
 */
import type { Page } from "@playwright/test";
import { copyText } from "../copy.js";
import { expect, test } from "../hub/fixtures.ts";
import { pngOf, runColour } from "../add-photos.js";
import { askToJoin, copyInviteLink, createAlbum, setName, skipIntro, words } from "./steps.ts";

declare global {
  interface Window {
    __drift: number[];
    __stop: boolean;
    __observer: MutationObserver;
  }
}

const ALBUM = "Batch order trip";
const PICKED = [1, 2, 3, 4, 5, 6].map((n) => `order-${n}.png`);

function twoPages(pages: Page[]): [Page, Page] {
  const [a, b] = pages;
  if (!a || !b) throw new Error("two instance pages are needed");
  return [a, b];
}

test("a batch lands in the order picked on both phones, Ada is told, Ben's album says who added them", async ({
  instancePages,
}) => {
  test.setTimeout(240_000);
  const [a, b] = twoPages(instancePages);
  await skipIntro([a, b]);
  await setName(a, { name: "Ada" });
  await setName(b, { name: "Ben" });
  await createAlbum(a, { name: ALBUM, file: "order-first.png", colour: 81 });
  const link = await copyInviteLink(a);
  await askToJoin(b, { link });
  await expect(a.getByText(copyText("album.wants_to_join", { folderName: ALBUM }))).toBeVisible({
    timeout: 60_000,
  });
  await a.getByRole("button", { name: copyText("album.accept_as_viewer"), exact: true }).click();
  await a
    .getByRole("link", { name: copyText("album.see_photos_in_this_album") })
    .first()
    .click();
  await expect(b).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });
  await expect(
    b.getByRole("button", { name: copyText("gallery.view", { name: "order-first.png" }) }),
  ).toBeVisible({
    timeout: 60_000,
  });
  // Ben has looked at the first photo, so only the batch is new.
  await b.waitForTimeout(2_500);

  await a.setInputFiles(
    "input[type=file]",
    PICKED.map((name, i) => ({
      name,
      mimeType: "image/png",
      buffer: pngOf(...runColour(82 + i)),
    })),
  );

  await expect(
    a
      .locator("[data-toast-host]")
      .getByText(words("add_photos.added_photos_to", { added: 6, album: ALBUM })),
    "Ada's end toast",
  ).toBeVisible({ timeout: 60_000 });
  await expect(
    a.locator("[data-toast-host]").getByRole("button", { name: copyText("albums.dismiss") }),
  ).toBeVisible();

  const expected = [...PICKED, "order-first.png"].map((name) =>
    copyText("gallery.view", { name: name }),
  );
  const phones: [string, Page][] = [
    ["Ada", a],
    ["Ben", b],
  ];
  for (const [who, page] of phones) {
    await expect
      .poll(
        () =>
          page
            .locator("[data-photo-tile]")
            .evaluateAll((els) => els.map((e) => e.getAttribute("aria-label"))),
        { message: `${who}'s photos in picked order`, timeout: 60_000 },
      )
      .toEqual(expected);
  }

  await expect(b.locator("[data-new-photos-line]"), "Ben's line").toHaveText(
    words("gallery.new_photos_from_one", {
      items: words("count.photos", { photos: 6 }),
      name: "Ada",
    }),
    { timeout: 60_000 },
  );
});

interface PngBatch {
  prefix: string;
  count: number;
  colour: number;
}

function pngs(options: PngBatch) {
  return Array.from({ length: options.count }, (_, index) => {
    const number = index + 1;
    return {
      name: `${options.prefix}-${number}.png`,
      mimeType: "image/png",
      buffer: pngOf(...runColour(options.colour + index)),
    };
  });
}

interface Sampling {
  page: Page;
  label?: string;
}

/** Samples how far a tile drifts from where it started, after each DOM change (once every observer has run) and each frame: the tile labelled `label`, else the first one wholly on screen. */
function startSampling(options: Sampling) {
  const { page, label } = options;
  return page.evaluate((name) => {
    const tiles = [...document.querySelectorAll("[data-photo-tile]")];
    const whole = tiles.find((tile) => {
      const box = tile.getBoundingClientRect();
      return box.top >= 0 && box.bottom <= window.innerHeight;
    });
    const held = name ? tiles.find((tile) => tile.getAttribute("aria-label") === name) : whole;
    if (!held) throw new Error("no photo tile to sample");
    const key = held.getAttribute("data-photo-tile");
    function top() {
      return [...document.querySelectorAll("[data-photo-tile]")]
        .find((tile) => tile.getAttribute("data-photo-tile") === key)
        ?.getBoundingClientRect().top;
    }
    const start = top();
    if (start === undefined) throw new Error("the sampled tile left the page");
    const origin: number = start;
    window.__drift = [];
    window.__stop = false;
    function sample() {
      window.__drift.push((top() ?? origin) - origin);
    }
    window.__observer = new MutationObserver(() => queueMicrotask(sample));
    window.__observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      characterData: true,
    });
    function frame() {
      sample();
      if (!window.__stop) requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }, label);
}

function stopSampling(page: Page) {
  return page.evaluate(() => {
    window.__stop = true;
    // An observer left running would feed this tile's drift into the next sampling.
    window.__observer.disconnect();
    return { max: Math.max(...window.__drift.map(Math.abs)), n: window.__drift.length };
  });
}

test("Ben's album holds still while Ada adds 60 photos, scrolled down and with a photo open", async ({
  instancePages,
}) => {
  test.setTimeout(360_000);
  const [a, b] = twoPages(instancePages);
  await skipIntro([a, b]);
  await setName(a, { name: "Ada" });
  await setName(b, { name: "Ben" });
  await b.setViewportSize({ width: 320, height: 640 });
  await createAlbum(a, { name: "Holds still trip", file: "still-1.png", colour: 120 });
  await a.setInputFiles(
    "input[type=file]",
    pngs({ prefix: "still", count: 8, colour: 121 }).slice(1),
  );
  await expect(a.locator("[data-photo-tile]")).toHaveCount(8, { timeout: 60_000 });
  const link = await copyInviteLink(a);
  await askToJoin(b, { link });
  await expect(
    a.getByText(copyText("album.wants_to_join", { folderName: "Holds still trip" })),
  ).toBeVisible({
    timeout: 60_000,
  });
  await a.getByRole("button", { name: copyText("album.accept_as_viewer"), exact: true }).click();
  await a
    .getByRole("link", { name: copyText("album.see_photos_in_this_album") })
    .first()
    .click();
  await expect(b.locator("[data-photo-tile]")).toHaveCount(8, { timeout: 60_000 });
  // Safari holds nothing on its own: turn the browser's holding off here too.
  await b.addStyleTag({ content: "*, html, body { overflow-anchor: none !important; }" });

  function askTop() {
    return b.evaluate(() => {
      const ask = document.querySelector("[data-ask-to-add]");
      if (!ask) throw new Error("no ask-to-add button");
      return ask.getBoundingClientRect().top + scrollY;
    });
  }
  await expect(b.locator("[data-ask-to-add]")).toBeVisible({ timeout: 30_000 });
  // The status block is sticky per album: it may already show from the first 8 photos.
  const askAtStart = await askTop();

  await b.evaluate(() => {
    const scroller = document.scrollingElement;
    if (!scroller) throw new Error("no scrolling element");
    scrollTo(0, scroller.scrollHeight);
  });
  await b.waitForTimeout(300);
  await startSampling({ page: b });
  await a.setInputFiles("input[type=file]", pngs({ prefix: "held", count: 60, colour: 130 }));
  await expect(b.locator("[data-photo-tile]")).toHaveCount(68, { timeout: 120_000 });
  await expect(b.locator("[data-photo-wait]")).toHaveCount(0, { timeout: 120_000 });
  await b.waitForTimeout(1_000);
  const scrolled = await stopSampling(b);
  expect(scrolled.max, "Ben's photo moved while Ada's 60 landed").toBeLessThanOrEqual(2);
  expect(scrolled.n).toBeGreaterThanOrEqual(30);
  // The status block sits under the Ask button, so the button does not move while photos land.
  await expect(b.locator("[data-photo-status]")).toHaveCount(1);
  expect(Math.abs((await askTop()) - askAtStart), "the Ask button moved").toBeLessThanOrEqual(1);

  await b.evaluate(() => scrollTo(0, 0));
  await b.waitForTimeout(300);
  await b
    .getByRole("button", { name: copyText("gallery.view", { name: "held-1.png" }) })
    .evaluate((tile) => {
      if (!("click" in tile)) throw new Error("the photo tile cannot be clicked");
      tile.click();
    });
  await expect(b.locator("[data-lightbox]")).toBeVisible();
  await startSampling({ page: b, label: copyText("gallery.view", { name: "held-1.png" }) });
  const before = await b.evaluate(() => {
    const tile = document.querySelector('[data-photo-tile][aria-label="View held-1.png"]');
    if (!tile) throw new Error("no held-1.png tile");
    return tile.getBoundingClientRect().top;
  });
  await a.setInputFiles("input[type=file]", pngs({ prefix: "open", count: 60, colour: 190 }));
  await expect(b.locator("[data-photo-tile]")).toHaveCount(128, { timeout: 120_000 });
  await expect(b.locator("[data-photo-wait]")).toHaveCount(0, { timeout: 120_000 });
  await b.waitForTimeout(1_000);
  const open = await stopSampling(b);
  expect(open.max, "Ben's open photo moved while Ada's 60 landed").toBeLessThanOrEqual(2);
  expect(open.n).toBeGreaterThanOrEqual(30);

  await b.keyboard.press("Escape");
  await expect(b.locator("[data-lightbox]")).toHaveCount(0);
  await b.waitForTimeout(600);
  const after = await b.evaluate(() => {
    const tile = document.querySelector('[data-photo-tile][aria-label="View held-1.png"]');
    if (!tile) throw new Error("no held-1.png tile");
    return { top: tile.getBoundingClientRect().top, scrollY: window.scrollY };
  });
  expect(Math.abs(after.top - before)).toBeLessThanOrEqual(2);
  expect(after.scrollY).toBeGreaterThan(0);
});

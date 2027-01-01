// @vitest-environment happy-dom
import type { Photo } from "@justus/core";
import { html, nothing, render } from "lit-html";
import { afterEach, beforeEach, expect, test } from "vite-plus/test";

import type { AlbumCover } from "../../cover-photo/cover-photo";
import { photoKey } from "../../machines/gallery-machine";
import { forgetColors, knownColor } from "./day-colors";
import { stripDays } from "./strip-days";

const realImage = globalThis.Image;

/** While `holding` is true, a picture's decode waits until its release in `held` is called. */
let holding = false;
const held: Array<() => void> = [];

const FakePicture = function () {
  return {
    crossOrigin: "",
    decoding: "",
    src: "",
    removeAttribute: () => undefined,
    decode(): Promise<void> {
      if (!holding) return Promise.resolve();
      return new Promise<void>((resolve) => {
        held.push(resolve);
      });
    },
  };
};

/** A canvas whose every pixel is #123456, so its average color is #123456. */
function fakeCanvas() {
  const context = {
    imageSmoothingQuality: "low",
    drawImage: () => undefined,
    getImageData: (...rect: number[]) => {
      const width = rect[2] ?? 0;
      const height = rect[3] ?? 0;
      const pixels = new Uint8ClampedArray(width * height * 4);
      for (let index = 0; index < pixels.length; index += 4) {
        pixels[index] = 0x12;
        pixels[index + 1] = 0x34;
        pixels[index + 2] = 0x56;
        pixels[index + 3] = 255;
      }
      return { data: pixels };
    },
  };
  return { width: 0, height: 0, getContext: () => context };
}

const realCreate = document.createElement.bind(document);

function fakeCreate(tagName: string) {
  return tagName === "canvas" ? fakeCanvas() : realCreate(tagName);
}

interface PhotoOptions {
  id: string;
}

interface PageOptions {
  covers: AlbumCover[];
  key: string;
}

interface SettleOptions {
  ms: number;
}

function photo(options: PhotoOptions): Photo {
  return {
    id: options.id,
    url: `/full/${options.id}`,
    name: `${options.id}.jpg`,
    mime: "image/jpeg",
    size: 1,
    addedAt: 0,
    takenAt: "2024-02-29T10:00:00",
    thumbUrl: `/t/${options.id}`,
    member: { key: "me", name: "Me" },
    mine: true,
  };
}

function coverOf(shown: Photo): AlbumCover {
  return { photo: shown, pictureUrl: `http://127.0.0.1/${shown.id}.jpg` };
}

function page(options: PageOptions) {
  return html`<div
    ${stripDays({ covers: options.covers, dayOf: () => undefined, openDay: () => undefined })}
  >
    <span data-day="2024-02-29" data-photo-tile=${options.key} data-motion-key=${options.key}></span>
  </div>`;
}

function settle(options: SettleOptions): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, options.ms);
  });
}

let host: HTMLElement = document.createElement("div");

beforeEach(() => {
  forgetColors();
  holding = false;
  held.length = 0;
  Object.defineProperty(globalThis, "Image", { configurable: true, value: FakePicture });
  Object.defineProperty(document, "createElement", { configurable: true, value: fakeCreate });
  host = document.createElement("div");
  document.body.append(host);
});

afterEach(() => {
  render(nothing, host);
  host.remove();
  Object.defineProperty(globalThis, "Image", { configurable: true, value: realImage });
  Reflect.deleteProperty(document, "createElement");
  forgetColors();
});

test("a day whose color is learned is painted, in the same element, without a re-render", async () => {
  const shown = photo({ id: "p1" });
  const key = photoKey(shown);
  render(page({ covers: [coverOf(shown)], key }), host);
  const tile = host.querySelector<HTMLElement>("span[data-day]");
  const before = tile?.style.backgroundColor;
  await settle({ ms: 0 });
  expect({
    before,
    after: tile?.style.backgroundColor,
    isSameTile: host.querySelector("span[data-day]") === tile,
    learned: knownColor(key),
  }).toEqual({ before: "", after: "#123456", isSameTile: true, learned: "#123456" });
});

test("leaving the page stops the learning: a color read afterwards is not painted or kept", async () => {
  const shown = photo({ id: "p2" });
  const key = photoKey(shown);
  holding = true;
  render(page({ covers: [coverOf(shown)], key }), host);
  const tile = host.querySelector<HTMLElement>("span[data-day]");
  render(nothing, host);
  for (const release of held) release();
  await settle({ ms: 0 });
  expect({ painted: tile?.style.backgroundColor, learned: knownColor(key) }).toEqual({
    painted: "",
    learned: undefined,
  });
});

test("a picture only another phone has is not read until it is here", async () => {
  const mine = photo({ id: "p3" });
  const key = photoKey(mine);
  const away = { ...mine, mine: false };
  render(page({ covers: [coverOf(away)], key }), host);
  await settle({ ms: 0 });
  const before = knownColor(key);
  render(page({ covers: [coverOf(mine)], key }), host);
  await settle({ ms: 0 });
  expect({ before, after: knownColor(key) }).toEqual({ before: undefined, after: "#123456" });
});

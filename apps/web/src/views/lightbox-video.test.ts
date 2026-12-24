// @vitest-environment happy-dom
import type { Photo } from "@justus/core";
import { nothing, render } from "lit-html";
import { afterEach, describe, expect, test } from "vite-plus/test";
import { lightboxActor, lightboxEvents } from "../machines/lightbox-machine";
import type { TileAdder } from "../utils/adder-dot";
import { find, videoPhoto } from "../video/fake-video";
import { photoTile } from "./gallery";
import { closeLightbox, lightboxView, openLightbox, step } from "./lightbox";

const POSTER = "http://phone.test/poster";
const { video: _video, ...plain } = videoPhoto({ id: "p" });
const photo: Photo = { ...plain, name: "beach.jpg", thumbUrl: "http://phone.test/thumb" };
const video: Photo = { ...videoPhoto({ id: "v", mine: true }), thumbUrl: POSTER };

const calls: string[] = [];
const hosts: HTMLElement[] = [];

/** No browser plays here, so the element only notes what it is told. */
Object.assign(HTMLVideoElement.prototype, {
  canPlayType: () => "probably",
  play: () => {
    calls.push("play");
    return Promise.resolve();
  },
  pause: () => void calls.push("pause"),
  load: () => void calls.push("load"),
});

/** Opens the viewer on the first of these and draws it. */
function mount(within: Photo[]) {
  openLightbox(within[0], within);
  const host = document.createElement("div");
  document.body.append(host);
  hosts.push(host);
  render(lightboxView(), host);
  return host;
}

/** A finger down and up on the same place, and the click it ends in. */
function tap(target: HTMLElement) {
  for (const type of ["touchstart", "touchend"]) {
    const touches = [{ clientX: 300, clientY: 0 }];
    const event = new Event(type, { bubbles: true });
    target.dispatchEvent(Object.assign(event, { touches, changedTouches: touches }));
  }
  target.click();
}

function controls(host: HTMLElement): string | undefined {
  return find(host, { selector: "[data-controls]" }).dataset.controls;
}

function pressPlay(host: HTMLElement) {
  tap(find(host, { selector: "[data-play-video]" }));
  return find(host, { selector: "video" });
}

function swipe(target: Element, y = 0) {
  for (const [type, x] of [
    ["touchstart", 300],
    ["touchend", 100],
  ] as const) {
    const event = new Event(type, { bubbles: true });
    const touches = [{ clientX: x, clientY: y }];
    target.dispatchEvent(Object.assign(event, { touches, changedTouches: touches }));
  }
}

function openId() {
  return lightboxActor.snapshot().context.photo?.id;
}

afterEach(() => {
  closeLightbox();
  for (const host of hosts.splice(0)) {
    render(nothing, host);
    host.remove();
  }
  calls.length = 0;
});

describe("a photo in the viewer", () => {
  test("has no player, and a key brings its hidden controls back", () => {
    const host = mount([photo, video]);
    tap(find(host, { selector: "[data-part=photo]" }));
    const hidden = controls(host);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab" }));
    const players = host.querySelectorAll("video").length;
    expect({ hidden, shown: controls(host), players }).toEqual({
      hidden: "hidden",
      shown: "shown",
      players: 0,
    });
  });

  test("has the video after it as a still picture that asks for nothing", () => {
    const host = mount([photo, video]);
    const beside = find(host, { selector: '[data-slide="1"]' });
    expect({
      pictures: [...beside.querySelectorAll("img")].map((image) => image.getAttribute("src")),
      isSpoken: beside.getAttribute("aria-hidden") !== "true",
      namesVideo: beside.innerHTML.includes(video.url),
    }).toEqual({ pictures: [POSTER], isSpoken: false, namesVideo: false });
  });
});

describe("a photo that failed to load beside the open one", () => {
  test("is asked for again when it opens", async () => {
    const next: Photo = { ...photo, id: "n", url: "http://phone.test/next", mine: true };
    const host = mount([photo, next]);
    await Promise.resolve();
    const image = find(host, { selector: `[data-slide="1"] img[src="${next.url}"]` });
    Object.defineProperties(image, { complete: { value: true }, naturalWidth: { value: 0 } });
    const asked: string[] = [];
    const set = image.setAttribute.bind(image);
    image.setAttribute = (name, value) => {
      asked.push(`${name} ${value}`);
      set(name, value);
    };
    step(1);
    await Promise.resolve();
    expect(asked.filter((change) => change.startsWith("src"))).toEqual([`src ${next.url}`]);
  });
});

describe("a finger on something that leaves the page", () => {
  function touch(target: Element, options: { type: string; x: number }) {
    const event = new Event(options.type, { bubbles: true, cancelable: true });
    const touches = [{ clientX: options.x, clientY: 0 }];
    target.dispatchEvent(Object.assign(event, { touches, changedTouches: touches }));
  }

  test("the play button gives way to the video, and the swipe goes on", () => {
    const host = mount([video, photo]);
    const play = find(host, { selector: "[data-play-video]" });
    touch(play, { type: "touchstart", x: 300 });
    touch(play, { type: "touchmove", x: 250 });
    play.click();
    const isGone = !play.isConnected;
    touch(play, { type: "touchmove", x: 80 });
    touch(play, { type: "touchend", x: 80 });
    const stage = find(host, { selector: "[data-viewer-stage]" });
    expect({ isGone, isDragged: stage.hasAttribute("data-dragged"), open: openId() }).toEqual({
      isGone: true,
      isDragged: false,
      open: photo.id,
    });
  });
});

describe("a video in the viewer", () => {
  test("hides its bars after a photo's were hidden, and its details open once a tap brings them back", () => {
    const former = ["Test friend"];
    const holders: Photo["holders"] = {
      kind: "inAlbum",
      here: true,
      previewHere: false,
      others: [],
      quiet: [],
      unsure: [],
      waiting: [],
      previews: [],
      former,
      left: [],
    };
    const host = mount([photo, { ...video, holders }]);
    tap(find(host, { selector: "[data-part=photo]" }));
    step(1);
    const hidden = controls(host);
    tap(find(host, { selector: "[data-video-frame]" }));
    const shown = controls(host);
    // Like a tap on an iPhone, click() moves no focus to the button.
    find(host, { selector: "[data-details-button]" }).click();
    const isNamed = host.querySelector("dialog")?.textContent?.includes("Test friend");
    expect({ hidden, shown, isNamed }).toEqual({ hidden: "hidden", shown: "shown", isNamed: true });
  });

  test("shows its poster and a play button, and names no address of the video", () => {
    const host = mount([video, photo]);
    expect(host.querySelector("[data-play-video]")).not.toBeNull();
    expect(host.innerHTML.includes(video.url)).toBe(false);
  });

  test("puts focus on Close when it opens", async () => {
    mount([video, photo]);
    await Promise.resolve();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Close");
  });

  test("stops when a swipe beside it steps on", () => {
    const host = mount([video, photo]);
    const element = pressPlay(host);
    swipe(find(host, { selector: "[data-part=player]" }));
    expect({ open: openId(), calls, hasSource: element.hasAttribute("src") }).toEqual({
      open: "p",
      calls: ["play", "pause", "load"],
      hasSource: false,
    });
  });

  test("steps on a swipe on the video itself, but not on its own controls", () => {
    const host = mount([video, photo]);
    const element = pressPlay(host);
    element.getBoundingClientRect = () => new DOMRect(0, 200, 390, 400);
    swipe(element, 560);
    const afterControls = openId();
    swipe(element, 500);
    expect({ afterControls, open: openId(), calls }).toEqual({
      afterControls: "v",
      open: "p",
      calls: ["play", "pause", "load"],
    });
  });

  test("a tap on the playing video hides the bars, but not one on its own controls or on play", () => {
    const host = mount([video, photo]);
    const element = pressPlay(host);
    const afterPlay = controls(host);
    element.getBoundingClientRect = () => new DOMRect(0, -400, 390, 400);
    tap(element);
    const afterControls = controls(host);
    element.getBoundingClientRect = () => new DOMRect(0, 0, 390, 400);
    tap(element);
    expect({ afterPlay, afterControls, afterTap: controls(host) }).toEqual({
      afterPlay: "shown",
      afterControls: "shown",
      afterTap: "hidden",
    });
  });

  test("stops when the viewer closes", () => {
    pressPlay(mount([video, photo]));
    closeLightbox();
    expect(calls).toEqual(["play", "pause", "load"]);
  });

  test("stops when it is deleted elsewhere", () => {
    pressPlay(mount([video, photo]));
    lightboxActor.send(lightboxEvents.photoListChanged.create({ photos: [photo] }));
    expect(calls).toEqual(["play", "pause", "load"]);
  });

  test("starts from the poster in a new element for the next video", () => {
    const next = { ...videoPhoto({ id: "w" }), thumbUrl: POSTER };
    const host = mount([video, next]);
    const first = pressPlay(host);
    step(1);
    expect(host.querySelector("video")).not.toBe(first);
    expect(host.querySelector("[data-play-video]")).not.toBeNull();
  });

  test("plays on while the album's list is read again", () => {
    const host = mount([video, photo]);
    const element = pressPlay(host);
    lightboxActor.send(lightboxEvents.photoListChanged.create({ photos: [{ ...video }, photo] }));
    expect(host.querySelector("video")).toBe(element);
    expect(calls).toEqual(["play"]);
  });

  test("closes on Escape pressed on the video", () => {
    const element = pressPlay(mount([video, photo]));
    element.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(openId()).toBeUndefined();
  });

  test("does not step on an arrow key pressed on the video", () => {
    const element = pressPlay(mount([video, photo]));
    element.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(openId()).toBe("v");
  });
});

describe("a video's tile", () => {
  function tile(item: Photo, adder?: TileAdder) {
    const host = document.createElement("div");
    render(photoTile(item, [item], adder), host);
    return find(host, { selector: "figure" });
  }

  test("shows its poster and length, and names both to a screen reader", () => {
    const figure = tile(video, { name: "Ben", color: undefined });
    expect({
      label: figure.getAttribute("aria-label"),
      src: figure.querySelector("img")?.getAttribute("src"),
      text: figure.textContent?.trim(),
    }).toEqual({
      label: "View video beach.mp4, 0:42, added by Ben, January 1, 1970",
      src: POSTER,
      text: "0:42",
    });
  });

  test("never points at the whole video when it has no poster", () => {
    const { outerHTML } = tile({ ...video, thumbUrl: undefined });
    expect(outerHTML.includes(video.url)).toBe(false);
  });

  test("leaves a photo's tile as it was", () => {
    const figure = tile(photo);
    expect(figure.getAttribute("aria-label")).toBe("View beach.jpg");
    expect(figure.querySelector("img")?.className).toBe(
      "aspect-square w-full object-cover transition duration-200 group-hover:brightness-90",
    );
  });
});

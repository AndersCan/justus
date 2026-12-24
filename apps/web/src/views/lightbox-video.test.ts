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

function pressPlay(host: HTMLElement) {
  find(host, { selector: "[data-play-video]" }).click();
  return find(host, { selector: "video" });
}

function swipe(target: Element) {
  for (const [type, x] of [
    ["touchstart", 300],
    ["touchend", 100],
  ] as const) {
    const event = new Event(type, { bubbles: true });
    const touches = [{ clientX: x, clientY: 0 }];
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

// First: a swipe suppresses taps for 350 ms.
describe("a photo in the viewer", () => {
  test("has no player, and a key brings its hidden controls back", () => {
    const host = mount([photo, video]);
    function controls(): string | undefined {
      return find(host, { selector: "[data-controls]" }).dataset.controls;
    }
    find(host, { selector: "[data-part=photo]" }).click();
    const hidden = controls();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab" }));
    expect({ hidden, shown: controls(), players: host.querySelectorAll("video").length }).toEqual({
      hidden: "hidden",
      shown: "shown",
      players: 0,
    });
  });
});

describe("a video in the viewer", () => {
  test("says who has it on the first tap after a photo's controls were hidden", () => {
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
    lightboxActor.send(lightboxEvents.photoTapped.create());
    step(1);
    // Like a tap on an iPhone, click() moves no focus to the button.
    find(host, { selector: "[data-holders-row]" }).click();
    expect(host.querySelector("dialog")?.textContent).toContain("Test friend");
  });

  test("shows its poster and a play button, and names no address of the video", () => {
    const host = mount([video, photo]);
    expect(host.querySelector("[data-play-video]")).not.toBeNull();
    expect(host.innerHTML.includes(video.url)).toBe(false);
  });

  test("says its size under it, and a photo says none", () => {
    const sizeUnder = (host: ParentNode) =>
      host.querySelector("[data-video-size]")?.textContent?.trim();
    expect(sizeUnder(mount([video, photo]))).toBe("Size: 12 MB");
    const { video: record } = video;
    const sharp: Photo = { ...video, video: record && { ...record, quality: "high" } };
    expect(sizeUnder(mount([sharp]))).toBe("Size: 12 MB, high quality");
    expect(sizeUnder(mount([photo, video]))).toBeUndefined();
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

  test("keeps a swipe on the video itself for the video", () => {
    const host = mount([video, photo]);
    swipe(pressPlay(host));
    expect({ open: openId(), calls }).toEqual({ open: "v", calls: ["play"] });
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

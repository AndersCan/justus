// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { holdAnchor, photoAnchor, pickAnchor, type TileBox } from "./photo-anchor";
import { html, nothing, render } from "lit-html";
import { lightboxActor, lightboxEvents } from "../machines/lightbox-machine";
import type { Photo } from "@justus/core";
import { photoKey } from "../machines/gallery-machine";
import { repeat } from "lit-html/directives/repeat.js";

interface Place {
  key: string;
  top: number;
}

function tile(place: Place): TileBox {
  return { ...place, height: 100 };
}
const screenHeight = 640;

describe("pickAnchor", () => {
  interface Picking {
    tiles: TileBox[];
    held: Place;
  }

  function picked(options: Picking) {
    return pickAnchor({ ...options, screenHeight, scrollY: 300, openKey: undefined });
  }

  test("keeps the held tile that has not moved, though another tile now comes first", () => {
    expect(
      picked({
        tiles: [tile({ key: "new", top: 60 }), tile({ key: "a", top: 60 })],
        held: { key: "a", top: 60 },
      }),
    ).toBe("a");
  });

  test("drops the held tile once the person scrolled it elsewhere", () => {
    expect(
      picked({
        tiles: [tile({ key: "b", top: 20 }), tile({ key: "a", top: 120 })],
        held: { key: "a", top: 60 },
      }),
    ).toBe("b");
    expect(
      picked({
        tiles: [tile({ key: "b", top: 20 }), tile({ key: "a", top: 60 })],
        held: { key: "gone", top: 60 },
      }),
    ).toBe("b");
  });

  test("a held tile that moved by a whole pixel is dropped", () => {
    expect(
      picked({
        tiles: [tile({ key: "b", top: 20 }), tile({ key: "a", top: 61 })],
        held: { key: "a", top: 60 },
      }),
    ).toBe("b");
  });

  test("drops a held tile that is off the screen, above or below", () => {
    expect(
      picked({
        tiles: [tile({ key: "a", top: -100 }), tile({ key: "b", top: 20 })],
        held: { key: "a", top: -100 },
      }),
    ).toBe("b");
    expect(
      picked({
        tiles: [tile({ key: "b", top: 20 }), tile({ key: "a", top: 640 })],
        held: { key: "a", top: 640 },
      }),
    ).toBe("b");
    expect(
      picked({
        tiles: [tile({ key: "a", top: -99 }), tile({ key: "b", top: 20 })],
        held: { key: "a", top: -99 },
      }),
    ).toBe("a");
    expect(
      picked({
        tiles: [tile({ key: "b", top: 20 }), tile({ key: "a", top: 639 })],
        held: { key: "a", top: 639 },
      }),
    ).toBe("a");
  });

  test("never holds a tile at the top of the page with no photo open, held or not", () => {
    const tiles = [tile({ key: "a", top: 60 })];
    expect(
      pickAnchor({
        tiles,
        screenHeight,
        scrollY: 0,
        openKey: undefined,
        held: { key: "a", top: 60 },
      }),
    ).toBeUndefined();
  });

  test("holds nothing at the top of the page with no photo open", () => {
    expect(
      pickAnchor({
        tiles: [tile({ key: "a", top: 10 })],
        screenHeight,
        scrollY: 0,
        openKey: undefined,
        held: undefined,
      }),
    ).toBeUndefined();
  });

  test("scrolled down, holds the first tile wholly on screen, not the part-visible one above", () => {
    const tiles = [
      tile({ key: "a", top: -40 }),
      tile({ key: "b", top: 60 }),
      tile({ key: "c", top: 160 }),
    ];
    expect(
      pickAnchor({ tiles, screenHeight, scrollY: 300, openKey: undefined, held: undefined }),
    ).toBe("b");
  });

  test("a tile whose top is exactly at the top of the screen is wholly on screen", () => {
    const tiles = [tile({ key: "a", top: -40 }), tile({ key: "b", top: 0 })];
    expect(
      pickAnchor({ tiles, screenHeight, scrollY: 300, openKey: undefined, held: undefined }),
    ).toBe("b");
  });

  test("a tile whose bottom is exactly at the bottom of the screen is wholly on screen", () => {
    const tiles = [tile({ key: "a", top: -40 }), tile({ key: "b", top: 540 })];
    expect(
      pickAnchor({ tiles, screenHeight, scrollY: 300, openKey: undefined, held: undefined }),
    ).toBe("b");
  });

  test("an open photo is held at the top of the page and when it is below the screen", () => {
    const tiles = [tile({ key: "a", top: 10 }), tile({ key: "b", top: 900 })];
    const top = { tiles, screenHeight, scrollY: 0, held: undefined };
    expect(pickAnchor({ ...top, openKey: "b" })).toBe("b");
    expect(pickAnchor({ ...top, openKey: "gone" })).toBeUndefined();
  });
});

let scrollY: number;
let pageHeight: number;
let pushed: number;
let measured: Set<string | undefined>;
let hosts: HTMLElement[] = [];
let scrollBy: ReturnType<typeof vi.fn>;

function photoOf(id: string): Photo {
  return {
    id,
    url: `blob:${id}`,
    name: id,
    mime: "image/jpeg",
    size: 1,
    addedAt: 0,
    member: { key: "m", name: "M" },
  };
}

beforeEach(() => {
  scrollY = 0;
  pageHeight = 100_000;
  Object.defineProperty(document.documentElement, "scrollHeight", {
    get: () => pageHeight,
    configurable: true,
  });
  pushed = 0;
  measured = new Set();
  scrollBy = vi.fn((options: ScrollToOptions) => {
    scrollY += options.top ?? 0;
  });
  Object.defineProperty(window, "scrollY", { get: () => scrollY, configurable: true });
  Object.defineProperty(window, "scrollBy", { value: scrollBy, configurable: true });
  window.innerHeight = screenHeight;
  Object.defineProperty(HTMLElement.prototype, "offsetTop", {
    get(this: HTMLElement) {
      measured.add(this.dataset.photoTile);
      return Number(this.dataset.top ?? 0) + pushed;
    },
    configurable: true,
  });
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
    get(this: HTMLElement) {
      return Number(this.dataset.height ?? 0);
    },
    configurable: true,
  });
  Object.defineProperty(HTMLElement.prototype, "offsetParent", {
    get: () => undefined,
    configurable: true,
  });
});

afterEach(() => {
  for (const host of hosts) render(nothing, host);
  hosts = [];
  lightboxActor.send(lightboxEvents.closed.create());
  document.body.replaceChildren();
  document.documentElement.style.overflowAnchor = "";
});

type Tops = Record<string, number>;

interface PageView {
  tops: Tops;
  settle?: string;
}

function page(view: PageView) {
  const { tops, settle = "album:f1|added|m" } = view;
  return html`<div ${photoAnchor(settle)}>
    ${repeat(
      Object.entries(tops),
      ([id]) => id,
      ([id, top]) =>
        html`<figure
          data-photo-tile=${photoKey(photoOf(id))}
          data-top=${top}
          data-height="100"
        ></figure>`,
    )}
  </div>`;
}

function flush() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

interface Mounting {
  tops: Tops;
  scroll: number;
}

async function mount(options: Mounting) {
  const host = document.createElement("div");
  document.body.append(host);
  hosts.push(host);
  scrollY = options.scroll;
  render(page({ tops: options.tops }), host);
  await flush();
  window.dispatchEvent(new Event("scroll"));
  async function change(tops: Tops, again?: Omit<PageView, "tops">) {
    render(page({ tops, ...again }), host);
    await flush();
  }
  return { host, change };
}

describe("photoAnchor", () => {
  test("scrolled down, new photos on top scroll the page by their height", async () => {
    const { host, change } = await mount({ tops: { old1: 500, old2: 600 }, scroll: 450 });
    await change({ new1: 500, old1: 790, old2: 890 });
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 290, behavior: "instant" });
    await change({ new1: 500, old1: 790, old2: 890, last: 1500 });
    expect(scrollBy).toHaveBeenCalledTimes(1);
    // Another sort holds nothing across the switch: the new first tile on screen is picked.
    await change({ new1: 800, old1: 790 }, { settle: "album:f1|taken|m" });
    await change({ new1: 1090, old1: 790 }, { settle: "album:f1|taken|m" });
    expect(scrollBy).toHaveBeenCalledTimes(2);
    expect(scrollBy).toHaveBeenLastCalledWith({ top: 290, behavior: "instant" });
    // A count above the photos that wraps to a second line is held too.
    const line = document.createTextNode("1 new photo");
    host.firstElementChild?.prepend(line);
    await flush();
    pushed = 28;
    line.data = "10 new photos";
    await flush();
    expect(scrollBy).toHaveBeenLastCalledWith({ top: 28, behavior: "instant" });
  });

  test("measures only down to the first tile below the screen, unless a photo is open", async () => {
    const tops = { a: 460, b: 560, c: 1090, d: 1200, e: 1300 };
    await mount({ tops, scroll: 450 });
    measured.clear();
    window.dispatchEvent(new Event("scroll"));
    expect([...measured].sort()).toEqual(["/a", "/b", "/c"]);
    lightboxActor.send(lightboxEvents.opened.create({ photo: photoOf("e"), within: undefined }));
    measured.clear();
    window.dispatchEvent(new Event("scroll"));
    expect([...measured].sort()).toEqual(["/a", "/b", "/c", "/d", "/e"]);
  });

  test("a second page keeps holding after the first one goes", async () => {
    const first = await mount({ tops: { old1: 500 }, scroll: 450 });
    await mount({ tops: { other1: 500 }, scroll: 450 });
    render(nothing, first.host);
    pushed = 60;
    holdAnchor();
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 60, behavior: "instant" });
  });

  test("at the top of the page with no photo open the grid is pushed down", async () => {
    const { change } = await mount({ tops: { old1: 10, old2: 110 }, scroll: 0 });
    await change({ new1: 10, old1: 300, old2: 400 });
    expect(scrollBy).not.toHaveBeenCalled();
  });

  test("a photo open at the top of the page stays where it is", async () => {
    const { change } = await mount({ tops: { old1: 10, old2: 110 }, scroll: 0 });
    lightboxActor.send(lightboxEvents.opened.create({ photo: photoOf("old2"), within: undefined }));
    await change({ new1: 10, old1: 300, old2: 400 });
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 290, behavior: "instant" });
  });

  test("a change that moves nothing scrolls nothing", async () => {
    const { change } = await mount({ tops: { old1: 500 }, scroll: 450 });
    await change({ old1: 500, extra: 900 });
    expect(scrollBy).not.toHaveBeenCalled();
  });

  test("an open photo far below the screen is held", async () => {
    const { change } = await mount({ tops: { old1: 10, old2: 2000 }, scroll: 0 });
    lightboxActor.send(lightboxEvents.opened.create({ photo: photoOf("old2"), within: undefined }));
    await change({ new1: 10, old1: 300, old2: 2290 });
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 290, behavior: "instant" });
  });

  test("follows where the person scrolled to", async () => {
    const { change } = await mount({ tops: { old1: 500, old2: 600 }, scroll: 450 });
    scrollY = 550;
    window.dispatchEvent(new Event("scroll"));
    await change({ old1: 500, old2: 890 });
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 290, behavior: "instant" });
  });

  test("follows a resized screen", async () => {
    const { change } = await mount({ tops: { a: 410, b: 510 }, scroll: 450 });
    window.innerHeight = 50;
    window.dispatchEvent(new Event("resize"));
    await change({ a: 410, b: 800 });
    expect(scrollBy).not.toHaveBeenCalled();
    await change({ a: 700, b: 800 });
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 290, behavior: "instant" });
  });

  test("the held photo stays the held one when new photos move it to the other column", async () => {
    const { change } = await mount({ tops: { a: 500, b: 500 }, scroll: 450 });
    await change({ new1: 500, a: 500, b: 600 });
    await change({ new2: 500, new1: 500, a: 600, b: 600 });
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 100, behavior: "instant" });
  });

  test("a scroll not yet reported is not undone", async () => {
    const { change } = await mount({ tops: { old1: 500 }, scroll: 450 });
    scrollY = 300;
    await change({ old1: 528 });
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 28, behavior: "instant" });
  });

  test("a page that shrank under someone at its end is not scrolled twice", async () => {
    const { change } = await mount({ tops: { old1: 500 }, scroll: 450 });
    scrollY = 422;
    pageHeight = 422 + screenHeight;
    await change({ old1: 472 });
    expect(scrollBy).not.toHaveBeenCalled();
  });

  test("a scroll up that ends away from the page's end is not taken for the page shrinking", async () => {
    const { change } = await mount({ tops: { old1: 500 }, scroll: 450 });
    scrollY = 422;
    pageHeight = 424 + screenHeight;
    await change({ old1: 472 });
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: -28, behavior: "instant" });
  });

  test("scrolling down to the page's end before the report is kept", async () => {
    const { change } = await mount({ tops: { old1: 500 }, scroll: 450 });
    scrollY = 600;
    pageHeight = 600 + screenHeight;
    await change({ old1: 528 });
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 28, behavior: "instant" });
  });

  test("a page that shrank is not scrolled twice when it ends a rounded pixel short", async () => {
    const { change } = await mount({ tops: { old1: 500 }, scroll: 450 });
    scrollY = 422;
    pageHeight = 423 + screenHeight;
    await change({ old1: 472 });
    expect(scrollBy).not.toHaveBeenCalled();
  });

  test("a page that mounts with a photo already open holds it at the top", async () => {
    lightboxActor.send(lightboxEvents.opened.create({ photo: photoOf("old1"), within: undefined }));
    const { change } = await mount({ tops: { old1: 10 }, scroll: 0 });
    await change({ new1: 10, old1: 300 });
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 290, behavior: "instant" });
  });

  test("a page left and come back to holds again", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    hosts.push(host);
    scrollY = 450;
    const root = render(page({ tops: { old1: 500 } }), host);
    await flush();
    root.setConnected(false);
    expect(document.documentElement.style.overflowAnchor).toBe("");
    root.setConnected(true);
    // Where the photo sat before the page was left is not held against where it sits now.
    render(page({ tops: { old1: 600 } }), host);
    await flush();
    expect(scrollBy).not.toHaveBeenCalled();
    expect(document.documentElement.style.overflowAnchor).toBe("none");
    render(page({ tops: { old1: 890 } }), host);
    await flush();
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 290, behavior: "instant" });
  });

  test("refuses to sit anywhere but on an element", () => {
    const host = document.createElement("div");
    expect(() => render(html`<div>${photoAnchor("x")}</div>`, host)).toThrow(
      "photoAnchor-element-only",
    );
  });

  test("a page closed before it picked anew stays quiet", async () => {
    const { host } = await mount({ tops: { old1: 500 }, scroll: 450 });
    const picks: VoidFunction[] = [];
    const queue = globalThis.queueMicrotask;
    globalThis.queueMicrotask = (pick) => picks.push(pick);
    render(page({ tops: { old1: 500 }, settle: "mine|added|m" }), host);
    globalThis.queueMicrotask = queue;
    render(nothing, host);
    expect(picks).toHaveLength(1);
    expect(picks[0]).not.toThrow();
  });

  test("a tile's place counts every box it sits in", async () => {
    Object.defineProperty(HTMLElement.prototype, "offsetParent", {
      get(this: HTMLElement) {
        return this.dataset.photoTile === undefined ? undefined : this.parentElement;
      },
      configurable: true,
    });
    const { host } = await mount({ tops: { old1: 500 }, scroll: 450 });
    host.firstElementChild?.setAttribute("data-top", "28");
    await flush();
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 28, behavior: "instant" });
  });

  test("a photo re-created under the same key is still the held one", async () => {
    const { host, change } = await mount({ tops: { old1: 500 }, scroll: 450 });
    const figure = host.querySelector("figure")!;
    const copy = figure.cloneNode() as HTMLElement;
    copy.dataset.top = "790";
    figure.replaceWith(copy);
    await flush();
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 290, behavior: "instant" });
    await change({ old1: 790 });
  });

  test("turns the browser's own anchoring off while mounted and back on after", async () => {
    const stops: string[] = [];
    const subscribe = vi.spyOn(lightboxActor, "on").mockImplementation(() => () => {
      stops.push("lightbox");
    });
    const disconnect = vi.spyOn(MutationObserver.prototype, "disconnect").mockImplementation(() => {
      stops.push("observer");
    });
    const remove = vi.spyOn(window, "removeEventListener");
    const { host, change } = await mount({ tops: { old1: 500 }, scroll: 450 });
    expect(document.documentElement.style.overflowAnchor).toBe("none");
    // Drawing the page again subscribes nothing a second time.
    await change({ old1: 500 });
    expect(subscribe).toHaveBeenCalledTimes(1);
    render(nothing, host);
    expect(stops).toEqual(["observer", "lightbox"]);
    expect(remove.mock.calls.map(([type]) => type)).toEqual(["scroll", "resize"]);
    expect(document.documentElement.style.overflowAnchor).toBe("");
    subscribe.mockRestore();
    disconnect.mockRestore();
    document.body.append(host);
    await change({});
    expect(scrollBy).not.toHaveBeenCalled();
  });
});

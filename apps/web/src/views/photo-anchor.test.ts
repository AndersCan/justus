// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { html, nothing, render } from "lit-html";
import { repeat } from "lit-html/directives/repeat.js";
import { holdAnchor, pickAnchor, photoAnchor, type TileBox } from "./photo-anchor";
import { lightboxActor, lightboxEvents } from "../machines/lightbox-machine";
import { photoKey } from "../machines/gallery-machine";
import type { Photo } from "@justus/core";

const tile = (key: string, top: number): TileBox => ({ key, top, height: 100 });
const screenHeight = 640;

describe("pickAnchor", () => {
  const picked = (tiles: TileBox[], held: { key: string; top: number }) =>
    pickAnchor({ tiles, screenHeight, scrollY: 300, openKey: undefined, held });

  test("keeps the held tile that has not moved, though another tile now comes first", () => {
    expect(picked([tile("new", 60), tile("a", 60)], { key: "a", top: 60 })).toBe("a");
  });

  test("drops the held tile once the person scrolled it elsewhere", () => {
    expect(picked([tile("b", 20), tile("a", 120)], { key: "a", top: 60 })).toBe("b");
    expect(picked([tile("b", 20), tile("a", 60)], { key: "gone", top: 60 })).toBe("b");
  });

  test("drops a held tile that is off the screen, above or below", () => {
    expect(picked([tile("a", -100), tile("b", 20)], { key: "a", top: -100 })).toBe("b");
    expect(picked([tile("b", 20), tile("a", 640)], { key: "a", top: 640 })).toBe("b");
    expect(picked([tile("a", -99), tile("b", 20)], { key: "a", top: -99 })).toBe("a");
    expect(picked([tile("b", 20), tile("a", 639)], { key: "a", top: 639 })).toBe("a");
  });

  test("never holds a tile at the top of the page with no photo open, held or not", () => {
    const tiles = [tile("a", 60)];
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
        tiles: [tile("a", 10)],
        screenHeight,
        scrollY: 0,
        openKey: undefined,
        held: undefined,
      }),
    ).toBeUndefined();
  });

  test("scrolled down, holds the first tile wholly on screen, not the part-visible one above", () => {
    const tiles = [tile("a", -40), tile("b", 60), tile("c", 160)];
    expect(
      pickAnchor({ tiles, screenHeight, scrollY: 300, openKey: undefined, held: undefined }),
    ).toBe("b");
  });

  test("a tile whose top is exactly at the top of the screen is wholly on screen", () => {
    const tiles = [tile("a", -40), tile("b", 0)];
    expect(
      pickAnchor({ tiles, screenHeight, scrollY: 300, openKey: undefined, held: undefined }),
    ).toBe("b");
  });

  test("a tile whose bottom is exactly at the bottom of the screen is wholly on screen", () => {
    const tiles = [tile("a", -40), tile("b", 540)];
    expect(
      pickAnchor({ tiles, screenHeight, scrollY: 300, openKey: undefined, held: undefined }),
    ).toBe("b");
  });

  test("with only part-visible tiles, holds the first of them", () => {
    const tiles = [tile("a", -40), tile("b", 560)];
    expect(
      pickAnchor({ tiles, screenHeight, scrollY: 300, openKey: undefined, held: undefined }),
    ).toBe("a");
  });

  test("holds nothing when no tile is on screen", () => {
    const tiles = [tile("a", -300), tile("b", 900)];
    expect(
      pickAnchor({ tiles, screenHeight, scrollY: 300, openKey: undefined, held: undefined }),
    ).toBeUndefined();
  });

  test("an open photo is held at the top of the page and when it is below the screen", () => {
    const tiles = [tile("a", 10), tile("b", 900)];
    expect(pickAnchor({ tiles, screenHeight, scrollY: 0, openKey: "b", held: undefined })).toBe(
      "b",
    );
  });

  test("an open photo with no tile falls back to the scroll rule", () => {
    const tiles = [tile("a", 10)];
    expect(
      pickAnchor({ tiles, screenHeight, scrollY: 0, openKey: "gone", held: undefined }),
    ).toBeUndefined();
    expect(pickAnchor({ tiles, screenHeight, scrollY: 50, openKey: "gone", held: undefined })).toBe(
      "a",
    );
  });
});

let scrollY: number;
let pageHeight: number;
let pushed: number;
let measured: Set<string | undefined>;
let hosts: HTMLElement[] = [];
let scrollBy: ReturnType<typeof vi.fn>;

const photoOf = (id: string): Photo => ({
  id,
  url: `blob:${id}`,
  name: id,
  mime: "image/jpeg",
  size: 1,
  addedAt: 0,
  member: { key: "m", name: "M" },
});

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
  const layout = (name: string, attribute: string) =>
    Object.defineProperty(HTMLElement.prototype, name, {
      get(this: HTMLElement) {
        return Number(this.dataset[attribute] ?? 0);
      },
      configurable: true,
    });
  Object.defineProperty(HTMLElement.prototype, "offsetTop", {
    get(this: HTMLElement) {
      measured.add(this.dataset.photoTile);
      return Number(this.dataset.top ?? 0) + pushed;
    },
    configurable: true,
  });
  layout("offsetHeight", "height");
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

const page = (tops: Record<string, number>, settle = "album:f1|added|m") => html`<div
  ${photoAnchor(settle)}
>
  ${repeat(
    Object.entries(tops),
    ([id]) => id,
    ([id, top]) =>
      html`<figure data-photo-tile=${photoKey(photoOf(id))} data-top=${top} data-height="100"></figure>`,
  )}
</div>`;

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

async function mount(tops: Record<string, number>, scroll: number) {
  const host = document.createElement("div");
  document.body.append(host);
  hosts.push(host);
  scrollY = scroll;
  render(page(tops), host);
  await flush();
  window.dispatchEvent(new Event("scroll"));
  return {
    host,
    change: async (next: Record<string, number>, settle?: string) => {
      render(page(next, settle), host);
      await flush();
    },
  };
}

describe("photoAnchor", () => {
  test("scrolled down, new photos on top scroll the page by their height", async () => {
    const { change } = await mount({ old1: 500, old2: 600 }, 450);
    await change({ new1: 500, old1: 790, old2: 890 });
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 290, behavior: "instant" });
    await change({ new1: 500, old1: 790, old2: 890, last: 1500 });
    expect(scrollBy).toHaveBeenCalledTimes(1);
  });

  test("measures only down to the first tile below the screen, unless a photo is open", async () => {
    const tops = { a: 460, b: 560, c: 1100, d: 1200, e: 1300 };
    await mount(tops, 450);
    measured.clear();
    window.dispatchEvent(new Event("scroll"));
    expect([...measured].sort()).toEqual(["/a", "/b", "/c"]);
    lightboxActor.send(lightboxEvents.opened.create({ photo: photoOf("e"), within: undefined }));
    measured.clear();
    window.dispatchEvent(new Event("scroll"));
    expect([...measured].sort()).toEqual(["/a", "/b", "/c", "/d", "/e"]);
  });

  test("a change in a line of text above the photos moves the page too", async () => {
    const { host } = await mount({ old1: 500 }, 450);
    const line = document.createTextNode("1 new photo");
    host.firstElementChild?.prepend(line);
    await flush();
    pushed = 28;
    line.data = "10 new photos";
    await flush();
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 28, behavior: "instant" });
  });

  test("a second page keeps holding after the first one goes", async () => {
    const first = await mount({ old1: 500 }, 450);
    const second = await mount({ other1: 500 }, 450);
    render(nothing, first.host);
    pushed = 60;
    holdAnchor();
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 60, behavior: "instant" });
    render(nothing, second.host);
  });

  test("at the top of the page with no photo open the grid is pushed down", async () => {
    const { change } = await mount({ old1: 10, old2: 110 }, 0);
    await change({ new1: 10, old1: 300, old2: 400 });
    expect(scrollBy).not.toHaveBeenCalled();
  });

  test("a photo open at the top of the page stays where it is", async () => {
    const { change } = await mount({ old1: 10, old2: 110 }, 0);
    lightboxActor.send(lightboxEvents.opened.create({ photo: photoOf("old2"), within: undefined }));
    await change({ new1: 10, old1: 300, old2: 400 });
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 290, behavior: "instant" });
  });

  test("a new album, sort or density holds nothing across the switch", async () => {
    const { change } = await mount({ old1: 500 }, 450);
    await change({ other1: 500, old1: 790 }, "album:f2|added|m");
    expect(scrollBy).not.toHaveBeenCalled();
    await change({ fresh: 500, other1: 600, old1: 890 }, "album:f2|added|m");
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 100, behavior: "instant" });
  });

  test("a change that moves nothing scrolls nothing", async () => {
    const { change } = await mount({ old1: 500 }, 450);
    await change({ old1: 500, extra: 900 });
    expect(scrollBy).not.toHaveBeenCalled();
  });

  test("an open photo far below the screen is held", async () => {
    const { change } = await mount({ old1: 10, old2: 2000 }, 0);
    lightboxActor.send(lightboxEvents.opened.create({ photo: photoOf("old2"), within: undefined }));
    await change({ new1: 10, old1: 300, old2: 2290 });
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 290, behavior: "instant" });
  });

  test("follows where the person scrolled to", async () => {
    const { change } = await mount({ old1: 500, old2: 600 }, 450);
    scrollY = 550;
    window.dispatchEvent(new Event("scroll"));
    await change({ old1: 500, old2: 890 });
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 290, behavior: "instant" });
  });

  test("follows a resized screen", async () => {
    const { change } = await mount({ a: 410, b: 510 }, 450);
    window.innerHeight = 50;
    window.dispatchEvent(new Event("resize"));
    await change({ a: 410, b: 800 });
    expect(scrollBy).not.toHaveBeenCalled();
    await change({ a: 700, b: 800 });
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 290, behavior: "instant" });
  });

  test("the held photo stays the held one when new photos move it to the other column", async () => {
    const { change } = await mount({ a: 500, b: 500 }, 450);
    await change({ new1: 500, a: 500, b: 600 });
    await change({ new2: 500, new1: 500, a: 600, b: 600 });
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 100, behavior: "instant" });
  });

  test("a scroll not yet reported is not undone", async () => {
    const { change } = await mount({ old1: 500 }, 450);
    scrollY = 300;
    await change({ old1: 528 });
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 28, behavior: "instant" });
  });

  test("a page that shrank under someone at its end is not scrolled twice", async () => {
    const { change } = await mount({ old1: 500 }, 450);
    scrollY = 422;
    pageHeight = 422 + screenHeight;
    await change({ old1: 472 });
    expect(scrollBy).not.toHaveBeenCalled();
  });

  test("a scroll up that ends away from the page's end is not taken for the page shrinking", async () => {
    const { change } = await mount({ old1: 500 }, 450);
    scrollY = 422;
    pageHeight = 424 + screenHeight;
    await change({ old1: 472 });
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: -28, behavior: "instant" });
  });

  test("scrolling down to the page's end before the report is kept", async () => {
    const { change } = await mount({ old1: 500 }, 450);
    scrollY = 600;
    pageHeight = 600 + screenHeight;
    await change({ old1: 528 });
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 28, behavior: "instant" });
  });

  test("a new settle holds nothing even when the held photo stayed put", async () => {
    const { change } = await mount({ a: 500, b: 600 }, 450);
    await change({ b: 460, a: 500 }, "album:f1|taken|m");
    await change({ b: 750, a: 500 }, "album:f1|taken|m");
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 290, behavior: "instant" });
  });

  test("a page that shrank is not scrolled twice when it ends a rounded pixel short", async () => {
    const { change } = await mount({ old1: 500 }, 450);
    scrollY = 422;
    pageHeight = 423 + screenHeight;
    await change({ old1: 472 });
    expect(scrollBy).not.toHaveBeenCalled();
  });

  test("a new settle picks anew even when nothing on the page changed", async () => {
    const { change } = await mount({ old1: 500 }, 0);
    scrollY = 450;
    await change({ old1: 500 }, "mine|added|m");
    await change({ old1: 790 }, "mine|added|m");
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 290, behavior: "instant" });
  });

  test("a page that mounts with a photo already open holds it at the top", async () => {
    lightboxActor.send(lightboxEvents.opened.create({ photo: photoOf("old1"), within: undefined }));
    const { change } = await mount({ old1: 10 }, 0);
    await change({ new1: 10, old1: 300 });
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 290, behavior: "instant" });
  });

  test("a page left and come back to holds again", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    hosts.push(host);
    const root = render(page({ old1: 500 }), host);
    await flush();
    root.setConnected(false);
    expect(document.documentElement.style.overflowAnchor).toBe("");
    root.setConnected(true);
    scrollY = 450;
    render(page({ old1: 500 }), host);
    await flush();
    expect(document.documentElement.style.overflowAnchor).toBe("none");
    render(page({ old1: 790 }), host);
    await flush();
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 290, behavior: "instant" });
  });

  test("a tile's place counts every box it sits in", async () => {
    Object.defineProperty(HTMLElement.prototype, "offsetParent", {
      get(this: HTMLElement) {
        return this.dataset.photoTile === undefined ? undefined : this.parentElement;
      },
      configurable: true,
    });
    const { host } = await mount({ old1: 500 }, 450);
    host.firstElementChild?.setAttribute("data-top", "28");
    await flush();
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 28, behavior: "instant" });
  });

  test("a photo re-created under the same key is still the held one", async () => {
    const { host, change } = await mount({ old1: 500 }, 450);
    const figure = host.querySelector("figure")!;
    const copy = figure.cloneNode() as HTMLElement;
    copy.dataset.top = "790";
    figure.replaceWith(copy);
    await flush();
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 290, behavior: "instant" });
    await change({ old1: 790 });
  });

  test("a held photo that was deleted scrolls nothing", async () => {
    const { change } = await mount({ old1: 500, old2: 600 }, 450);
    await change({ old2: 100 });
    expect(scrollBy).not.toHaveBeenCalled();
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
    const { host, change } = await mount({ old1: 500 }, 450);
    expect(document.documentElement.style.overflowAnchor).toBe("none");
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

  test("holdAnchor scrolls the page, and does nothing when no page is mounted", async () => {
    holdAnchor();
    expect(scrollBy).not.toHaveBeenCalled();
    const { host } = await mount({ old1: 500 }, 450);
    host.querySelector("figure")?.setAttribute("data-top", "560");
    holdAnchor();
    expect(scrollBy).toHaveBeenCalledWith({ top: 60, behavior: "instant" });
    scrollBy.mockClear();
    render(nothing, host);
    holdAnchor();
    expect(scrollBy).not.toHaveBeenCalled();
  });
});

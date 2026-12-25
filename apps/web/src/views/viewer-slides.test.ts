// @vitest-environment happy-dom
import type { Photo } from "@justus/core";
import { render } from "lit-html";
import { describe, expect, test } from "vite-plus/test";
import { viewerSlides } from "./viewer-slides";

const HERE: Photo["holders"] = {
  kind: "inAlbum",
  here: true,
  previewHere: false,
  others: [],
  quiet: [],
  unsure: [],
  waiting: [],
  previews: [],
  former: [],
  left: [],
};

function photo(id: string, change: Partial<Photo> = {}): Photo {
  return {
    id,
    url: `/full/${id}`,
    thumbUrl: `/small/${id}`,
    name: `${id}.jpg`,
    mime: "image/jpeg",
    size: 1,
    addedAt: 0,
    member: { key: "m", name: "Anna" },
    ...change,
  };
}

function show(open: Photo, sequence: Photo[], host = document.createElement("div")) {
  render(viewerSlides(open, { sequence, player: undefined }), host);
  return host;
}

function picturesAt(host: HTMLElement, place: string): (string | null)[] {
  const images = host.querySelectorAll(`[data-slide="${place}"] img`);
  return [...images].map((image) => image.getAttribute("src"));
}

const open = photo("open");

describe("the photo beside the open one", () => {
  test("is only its small picture while another phone has it, so it is not fetched before it is opened", () => {
    const host = show(open, [open, photo("next")]);
    expect(picturesAt(host, "1")).toEqual(["/small/next"]);
  });

  test("is loaded in full when it is on this phone", () => {
    const added = photo("before", { mine: true });
    const fetched = photo("next", { holders: HERE });
    const host = show(open, [added, open, fetched]);
    expect([picturesAt(host, "-1"), picturesAt(host, "1")]).toEqual([
      ["/small/before", "/full/before"],
      ["/small/next", "/full/next"],
    ]);
  });

  test("is not loaded before it opens when it has no small picture: it may be the camera's own file", () => {
    const next = photo("next", { thumbUrl: undefined, mine: true, size: 9_000_000 });
    const host = show(open, [open, next]);
    const beside = picturesAt(host, "1");
    show(next, [open, next], host);
    expect([beside, picturesAt(host, "0")]).toEqual([[], ["/full/next"]]);
  });

  test("is loaded in full without a small picture when its file is small, but only from this phone", () => {
    const old = { thumbUrl: undefined, size: 90_000 };
    const host = show(open, [photo("before", old), open, photo("next", { ...old, mine: true })]);
    expect([picturesAt(host, "-1"), picturesAt(host, "1")]).toEqual([[], ["/full/next"]]);
  });

  test("keeps its small picture on screen as it opens, with the full one over it", () => {
    const next = photo("next");
    const host = show(open, [open, next]);
    const small = host.querySelector('[data-slide="1"] img');
    show(next, [open, next], host);
    expect(picturesAt(host, "0")).toEqual(["/small/next", "/full/next"]);
    expect(host.querySelector('[data-slide="0"] img')).toBe(small);
  });
});

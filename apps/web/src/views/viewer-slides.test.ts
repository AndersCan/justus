// @vitest-environment happy-dom
import type { Photo } from "@justus/core";
import { render } from "lit-html";
import { describe, expect, test } from "vite-plus/test";
import type { FullPhotoState } from "../machines/photo/full-photo-machine";
import { type FullPhotoView, viewerSlides } from "./viewer-slides";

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

interface FullCalls {
  drawn: string[];
  failed: string[];
}

function fullView(state: FullPhotoState, calls: FullCalls): FullPhotoView {
  return {
    withState: (draw) => draw(state),
    drawn: (id: string) => {
      calls.drawn.push(id);
    },
    failed: (id: string) => {
      calls.failed.push(id);
    },
  };
}

interface ShowFullOptions {
  sequence: Photo[];
  fullPhoto: FullPhotoView;
}

function showFull(openPhoto: Photo, options: ShowFullOptions) {
  const host = document.createElement("div");
  render(
    viewerSlides(openPhoto, {
      sequence: options.sequence,
      player: undefined,
      fullPhoto: options.fullPhoto,
    }),
    host,
  );
  return host;
}

function labelOf(host: HTMLElement, place: string) {
  return host.querySelector(`[data-slide="${place}"] [data-small-copy]`) ?? undefined;
}

interface HeldByOptions {
  connected: boolean;
  name: string;
}

function heldBy(options: HeldByOptions): Photo["holders"] {
  return {
    kind: "inAlbum",
    here: false,
    previewHere: false,
    others: [{ key: options.name, name: options.name, connected: options.connected }],
    quiet: [],
    unsure: [],
    waiting: [],
    previews: [],
    former: [],
    left: [],
  };
}

describe("the small-copy label on the open photo", () => {
  test("says the connected holder is getting the full photo", () => {
    const calls: FullCalls = { drawn: [], failed: [] };
    const host = showFull(photo("open", { holders: heldBy({ connected: true, name: "Ben" }) }), {
      sequence: [],
      fullPhoto: fullView("showingSmallCopy", calls),
    });
    expect(labelOf(host, "0")?.textContent?.trim()).toBe("Small copy. Getting the full photo…");
  });

  test("says no phone with the full photo is connected, when no one person is known", () => {
    const calls: FullCalls = { drawn: [], failed: [] };
    const host = showFull(photo("open", { holders: heldBy({ connected: false, name: "" }) }), {
      sequence: [],
      fullPhoto: fullView("showingSmallCopy", calls),
    });
    expect(labelOf(host, "0")?.textContent?.trim()).toBe(
      "Small copy. No phone with the full photo is connected.",
    );
  });

  test("says it couldn't get the full photo when a connected phone was asked and the request failed", () => {
    const calls: FullCalls = { drawn: [], failed: [] };
    const host = showFull(photo("open", { holders: heldBy({ connected: true, name: "Ben" }) }), {
      sequence: [],
      fullPhoto: fullView("requestFailed", calls),
    });
    expect(labelOf(host, "0")?.textContent?.trim()).toBe(
      "Small copy. Couldn't get the full photo.",
    );
  });

  test("names the one other person whose phone has the full photo", () => {
    const calls: FullCalls = { drawn: [], failed: [] };
    const host = showFull(photo("open", { holders: heldBy({ connected: false, name: "Ben" }) }), {
      sequence: [],
      fullPhoto: fullView("requestFailed", calls),
    });
    expect(labelOf(host, "0")?.textContent?.trim()).toBe(
      "Small copy. Ben's phone isn't connected.",
    );
  });

  test("is not shown when the photo is held here, for a video, or in the gettingFull and full states", () => {
    const calls: FullCalls = { drawn: [], failed: [] };
    const sequence: Photo[] = [];
    const held = showFull(photo("open", { mine: true }), {
      sequence,
      fullPhoto: fullView("showingSmallCopy", calls),
    });
    const video = showFull(
      photo("open", {
        holders: heldBy({ connected: false, name: "Ben" }),
        video: { codec: "h264", quality: "default", durationMs: 1, width: 1, height: 1 },
      }),
      { sequence, fullPhoto: fullView("showingSmallCopy", calls) },
    );
    const getting = showFull(
      photo("open", { holders: heldBy({ connected: false, name: "Ben" }) }),
      {
        sequence,
        fullPhoto: fullView("gettingFull", calls),
      },
    );
    const full = showFull(photo("open", { holders: heldBy({ connected: false, name: "Ben" }) }), {
      sequence,
      fullPhoto: fullView("full", calls),
    });
    expect([held, video, getting, full].map((host) => labelOf(host, "0"))).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });

  test("hides the broken image after an error and shows it again after a later load", () => {
    const calls: FullCalls = { drawn: [], failed: [] };
    const host = showFull(photo("open", { holders: heldBy({ connected: false, name: "Ben" }) }), {
      sequence: [],
      fullPhoto: fullView("showingSmallCopy", calls),
    });
    const image = host.querySelector<HTMLImageElement>('[data-slide="0"] img[data-open-photo]');
    if (image === null) throw new Error("no open image");
    image.dispatchEvent(new Event("error"));
    expect([image.hidden, calls.failed]).toEqual([true, ["/open"]]);
    image.dispatchEvent(new Event("load"));
    expect([image.hidden, calls.drawn]).toEqual([false, ["/open"]]);
  });

  test("neighbour slides have no label", () => {
    const calls: FullCalls = { drawn: [], failed: [] };
    const open = photo("open", { holders: heldBy({ connected: false, name: "Ben" }) });
    const next = photo("next", { holders: heldBy({ connected: false, name: "Ben" }) });
    const host = showFull(open, {
      sequence: [open, next],
      fullPhoto: fullView("showingSmallCopy", calls),
    });
    expect([labelOf(host, "0") !== undefined, labelOf(host, "1")]).toEqual([true, undefined]);
  });
});

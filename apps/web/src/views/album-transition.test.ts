// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { albumSwap, photoSwap } from "./album-transition";
import type { AppPage } from "../machines/router-machine";

const grid: AppPage = { route: "photoAlbums", params: {} };
const page: AppPage = { route: "photoAlbum", params: { id: "a1" } };

/** An element on screen at `top`; happy-dom lays nothing out. */
function placed(el: HTMLElement, top = 100) {
  el.getBoundingClientRect = () => new DOMRect(0, top, 100, 100);
  return el;
}

/** The card of album `id`, and the cover on it. */
function card(id = "a1") {
  const el = document.createElement("a");
  el.dataset.albumCard = id;
  const cover = placed(document.createElement("img"));
  cover.dataset.albumCover = "/a";
  el.append(cover);
  document.body.append(el);
  return cover;
}

/** The open album: its cover's tile at `top`, and one other photo. */
function albumPage(top?: number) {
  const el = document.createElement("div");
  el.dataset.albumPage = "/a";
  const other = placed(document.createElement("figure"));
  other.dataset.photoTile = "/b";
  const own = placed(document.createElement("figure"), top);
  own.dataset.photoTile = "/a";
  el.append(other, own);
  document.body.append(el);
  return { own, other };
}

type Doc = { startViewTransition?: unknown };

const coverNow = () =>
  [...document.querySelectorAll<HTMLElement>('[data-vt="cover"]')].map((el) => el.tagName);

/** Notes what carries the cover's name, and what the page says, when the old page is drawn. */
function stubTransition() {
  const named: string[][] = [];
  const moves: (string | null)[] = [];
  const start = vi.fn((cb: () => void) => {
    named.push(coverNow());
    moves.push(document.documentElement.getAttribute("data-vt-page"));
    cb();
    return { ready: Promise.reject(new Error("skipped")), finished: Promise.resolve() };
  });
  (document as Doc).startViewTransition = start;
  return { start, named, moves };
}

function reduceMotion(on: boolean) {
  window.matchMedia = (() => ({ matches: on })) as never;
}

afterEach(() => {
  delete (document as Doc).startViewTransition;
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe("albumSwap", () => {
  test("without view transitions it applies once and restores the grid scroll", () => {
    reduceMotion(false);
    const scroll = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    const apply = vi.fn();
    Object.defineProperty(window, "scrollY", { value: 640, configurable: true });
    albumSwap(grid, page, apply);
    albumSwap(page, grid, apply);
    expect(apply).toHaveBeenCalledTimes(2);
    expect(scroll.mock.calls).toEqual([
      [0, 0],
      [0, 640],
    ]);
  });

  test("Reduce motion applies without a transition", () => {
    reduceMotion(true);
    const { start } = stubTransition();
    const apply = vi.fn();
    albumSwap(grid, page, apply);
    expect(apply).toHaveBeenCalledTimes(1);
    expect(start).not.toHaveBeenCalled();
  });

  test("opening moves the cover from its card to its own photo, then clears up", async () => {
    reduceMotion(false);
    vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    card("b2");
    const cover = card();
    const { named, moves } = stubTransition();
    let tiles: ReturnType<typeof albumPage> | undefined;
    albumSwap(grid, page, () => {
      document.body.replaceChildren();
      tiles = albumPage();
    });
    expect(named).toEqual([["IMG"]]);
    expect(moves).toEqual(["album-open"]);
    expect(cover.hasAttribute("data-vt")).toBe(false);
    expect(tiles?.own.dataset.vt).toBe("cover");
    expect(tiles?.other.dataset.vt).toBeUndefined();
    await new Promise((r) => setTimeout(r));
    expect(coverNow()).toEqual([]);
    expect(document.documentElement.hasAttribute("data-vt-page")).toBe(false);
  });

  test("going back moves the cover from its photo to the card, then clears up", async () => {
    reduceMotion(false);
    vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    albumPage();
    const { named, moves } = stubTransition();
    let cover: HTMLElement | undefined;
    albumSwap(page, grid, () => {
      document.body.replaceChildren();
      cover = card();
    });
    expect(named).toEqual([["FIGURE"]]);
    expect(moves).toEqual(["album-close"]);
    expect(cover?.dataset.vt).toBe("cover");
    await new Promise((r) => setTimeout(r));
    expect(coverNow()).toEqual([]);
  });

  test("a cover scrolled off screen in the album stays out of it", () => {
    reduceMotion(false);
    vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    albumPage(-500);
    const { start, named } = stubTransition();
    albumSwap(page, grid, () => {
      document.body.replaceChildren();
      card();
    });
    expect(start).toHaveBeenCalledTimes(1);
    expect(named).toEqual([[]]);
    expect(coverNow()).toEqual([]);
  });

  test("a name left on the kept album page does not make two covers", () => {
    reduceMotion(false);
    vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    card();
    stubTransition();
    albumSwap(grid, page, () => {
      document.body.replaceChildren();
      albumPage().other.setAttribute("data-vt", "cover");
    });
    const named = document.querySelectorAll<HTMLElement>('[data-vt="cover"]');
    expect([...named].map((el) => el.dataset.photoTile)).toEqual(["/a"]);
  });

  test("other moves swap plainly", () => {
    reduceMotion(false);
    const { start } = stubTransition();
    const apply = vi.fn();
    albumSwap(grid, grid, apply);
    albumSwap(undefined, page, apply);
    expect(apply).toHaveBeenCalledTimes(2);
    expect(start).not.toHaveBeenCalled();
  });

  test("a missing card still swaps", () => {
    reduceMotion(false);
    vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    stubTransition();
    const apply = vi.fn();
    albumSwap(grid, page, apply);
    expect(apply).toHaveBeenCalledTimes(1);
  });
});

test("the grid scroll is restored after the grid is back on screen", () => {
  reduceMotion(false);
  const order: string[] = [];
  vi.spyOn(window, "scrollTo").mockImplementation(() => void order.push("scroll"));
  albumSwap(page, grid, () => order.push("apply"));
  expect(order).toEqual(["apply", "scroll"]);
});

function tile() {
  const el = document.createElement("figure");
  el.dataset.photoTile = "/a";
  document.body.append(el);
  return el;
}

function stubPhotoTransition() {
  const seen: { tile: string | null; marked: boolean }[] = [];
  const start = vi.fn((cb: () => void) => {
    seen.push({
      tile: document.querySelector("[data-photo-tile]")?.getAttribute("data-vt") ?? null,
      marked: document.documentElement.hasAttribute("data-vt-photo"),
    });
    cb();
    return { ready: Promise.reject(new Error("skipped")), finished: Promise.resolve() };
  });
  (document as Doc).startViewTransition = start;
  return { start, seen };
}

describe("photoSwap", () => {
  test("no tile applies once without a transition", () => {
    reduceMotion(false);
    const { start } = stubPhotoTransition();
    const apply = vi.fn();
    photoSwap("/a", "open", apply);
    expect(apply).toHaveBeenCalledTimes(1);
    expect(start).not.toHaveBeenCalled();
    expect(document.documentElement.hasAttribute("data-vt-photo")).toBe(false);
  });

  test("a tile of another photo is not used", () => {
    reduceMotion(false);
    const { start } = stubPhotoTransition();
    tile();
    const apply = vi.fn();
    photoSwap("/b", "open", apply);
    expect(apply).toHaveBeenCalledTimes(1);
    expect(start).not.toHaveBeenCalled();
  });

  test("Reduce motion applies once and never names the tile", () => {
    reduceMotion(true);
    const { start } = stubPhotoTransition();
    const el = tile();
    const apply = vi.fn();
    photoSwap("/a", "open", apply);
    expect(apply).toHaveBeenCalledTimes(1);
    expect(start).not.toHaveBeenCalled();
    expect(el.hasAttribute("data-vt")).toBe(false);
  });

  test("without view transitions it applies once, synchronously", () => {
    reduceMotion(false);
    const el = tile();
    const apply = vi.fn();
    photoSwap("/a", "close", apply);
    expect(apply).toHaveBeenCalledTimes(1);
    expect(el.hasAttribute("data-vt")).toBe(false);
  });

  test("opening names the tile and marks the page, then clears both", async () => {
    reduceMotion(false);
    const { seen } = stubPhotoTransition();
    const el = tile();
    const apply = vi.fn();
    photoSwap("/a", "open", apply);
    expect(seen).toEqual([{ tile: "photo", marked: true }]);
    expect(apply).toHaveBeenCalledTimes(1);
    expect(el.hasAttribute("data-vt")).toBe(false);
    await new Promise((r) => setTimeout(r));
    expect(document.documentElement.hasAttribute("data-vt-photo")).toBe(false);
  });

  test("closing names the tile after the viewer goes, then clears both", async () => {
    reduceMotion(false);
    const { seen } = stubPhotoTransition();
    const el = tile();
    photoSwap("/a", "close", () => {
      expect(el.hasAttribute("data-vt")).toBe(false);
    });
    expect(seen).toEqual([{ tile: null, marked: true }]);
    expect(el.getAttribute("data-vt")).toBe("photo");
    await new Promise((r) => setTimeout(r));
    expect(document.querySelectorAll("[data-photo-tile][data-vt]")).toHaveLength(0);
    expect(document.documentElement.hasAttribute("data-vt-photo")).toBe(false);
  });
});

test("a close started during the open keeps the page marked when the open is skipped", async () => {
  reduceMotion(false);
  const finishes: (() => void)[] = [];
  (document as Doc).startViewTransition = vi.fn((cb: () => void) => {
    cb();
    return {
      ready: Promise.resolve(),
      finished: new Promise<void>((resolve) => finishes.push(resolve)),
    };
  });
  tile();
  photoSwap("/a", "open", () => {});
  photoSwap("/a", "close", () => {});
  finishes[0]();
  await new Promise((r) => setTimeout(r));
  expect(document.documentElement.hasAttribute("data-vt-photo")).toBe(true);
  expect(document.querySelector("[data-photo-tile]")?.getAttribute("data-vt")).toBe("photo");
  finishes[1]();
  await new Promise((r) => setTimeout(r));
  expect(document.documentElement.hasAttribute("data-vt-photo")).toBe(false);
  expect(document.querySelectorAll("[data-photo-tile][data-vt]")).toHaveLength(0);
});

interface Size {
  width: number;
  height: number;
}

/** A picture as loaded: happy-dom loads no images, so its natural size is set here. */
function loaded(size: Size) {
  const img = document.createElement("img");
  Object.defineProperty(img, "naturalWidth", { value: size.width });
  Object.defineProperty(img, "naturalHeight", { value: size.height });
  return img;
}

/** A picture that has not loaded. */
function unloaded() {
  return document.createElement("img");
}

/** The viewer, its first slide holding `content`. */
function viewer(content: HTMLElement) {
  const lightbox = document.createElement("div");
  lightbox.dataset.lightbox = "";
  const slide = document.createElement("div");
  slide.dataset.slide = "0";
  slide.append(content);
  lightbox.append(slide);
  document.body.append(lightbox);
  return slide;
}

function openPhoto(img: HTMLImageElement) {
  img.dataset.openPhoto = "";
  return img;
}

interface ViewerSeen {
  slide: string;
  ratio: string;
  mark: string;
}

/** Notes the viewer's slide and the page mark when the old page is drawn. */
function stubViewerTransition() {
  const seen: ViewerSeen[] = [];
  function start(draw: () => void) {
    const slide = document.querySelector<HTMLElement>('[data-slide="0"]');
    seen.push({
      slide: slide?.getAttribute("data-vt") ?? "",
      ratio: slide?.style.getPropertyValue("--photo-ratio") ?? "",
      mark: document.documentElement.getAttribute("data-vt-photo") ?? "",
    });
    draw();
    return { ready: Promise.reject(new Error("skipped")), finished: Promise.resolve() };
  }
  Object.assign(document, { startViewTransition: start });
  return seen;
}

describe("photoSwap of the open photo or video", () => {
  test("closing names the open slide with the photo's ratio, and the tile after", async () => {
    reduceMotion(false);
    const seen = stubViewerTransition();
    const slide = viewer(openPhoto(loaded({ width: 1600, height: 1000 })));
    const photoTile = tile();
    photoTile.append(loaded({ width: 400, height: 400 }));
    photoSwap("/a", "close", () => {});
    expect(seen).toEqual([{ slide: "photo", ratio: "1.6", mark: "" }]);
    expect(photoTile.getAttribute("data-vt")).toBe("photo");
    expect(document.documentElement.getAttribute("data-vt-photo")).toBe("close");
    await new Promise((r) => setTimeout(r));
    expect(slide.hasAttribute("data-vt")).toBe(false);
    expect(slide.style.getPropertyValue("--photo-ratio")).toBe("");
    expect(photoTile.hasAttribute("data-vt")).toBe(false);
    expect(document.documentElement.hasAttribute("data-vt-photo")).toBe(false);
  });

  test("opening names the viewer's photo with the tile's ratio, as the large picture has not loaded", async () => {
    reduceMotion(false);
    const seen = stubViewerTransition();
    const photoTile = tile();
    photoTile.append(loaded({ width: 1600, height: 1000 }));
    photoSwap("/a", "open", () => {
      viewer(openPhoto(unloaded()));
    });
    const slide = document.querySelector<HTMLElement>('[data-slide="0"]');
    expect(seen).toEqual([{ slide: "", ratio: "", mark: "" }]);
    expect(slide?.getAttribute("data-vt")).toBe("photo");
    expect(slide?.style.getPropertyValue("--photo-ratio")).toBe("1.6");
    expect(document.documentElement.getAttribute("data-vt-photo")).toBe("open");
    await new Promise((r) => setTimeout(r));
    expect(slide?.hasAttribute("data-vt")).toBe(false);
    expect(slide?.style.getPropertyValue("--photo-ratio")).toBe("");
    expect(document.documentElement.hasAttribute("data-vt-photo")).toBe(false);
  });

  test("closing a video names its frame, which has the video's shape already", async () => {
    reduceMotion(false);
    stubViewerTransition();
    tile().append(loaded({ width: 400, height: 400 }));
    const frame = document.createElement("div");
    frame.dataset.videoFrame = "";
    const slide = viewer(frame);
    photoSwap("/a", "close", () => {});
    expect(frame.getAttribute("data-vt")).toBe("photo");
    expect(slide.hasAttribute("data-vt")).toBe(false);
    expect(document.documentElement.getAttribute("data-vt-photo")).toBe("close");
    await new Promise((r) => setTimeout(r));
    expect(frame.hasAttribute("data-vt")).toBe(false);
  });

  test("opening a video names its frame, with no ratio to set", async () => {
    reduceMotion(false);
    stubViewerTransition();
    tile().append(loaded({ width: 400, height: 400 }));
    const frame = document.createElement("div");
    frame.dataset.videoFrame = "";
    photoSwap("/a", "open", () => {
      viewer(frame);
    });
    expect({
      named: frame.getAttribute("data-vt"),
      ratio: frame.style.getPropertyValue("--photo-ratio"),
      page: document.documentElement.getAttribute("data-vt-photo"),
    }).toEqual({ named: "photo", ratio: "", page: "open" });
    await new Promise((r) => setTimeout(r));
    expect(frame.hasAttribute("data-vt")).toBe(false);
  });

  test("closing with no viewer open names no picture and marks the page with no photo", async () => {
    reduceMotion(false);
    const seen = stubViewerTransition();
    tile().append(loaded({ width: 400, height: 400 }));
    let applied = 0;
    photoSwap("/a", "close", () => {
      applied += 1;
    });
    expect(applied).toBe(1);
    expect(seen).toEqual([{ slide: "", ratio: "", mark: "" }]);
    expect(document.documentElement.getAttribute("data-vt-photo")).toBe("");
    await new Promise((r) => setTimeout(r));
    expect(document.documentElement.hasAttribute("data-vt-photo")).toBe(false);
  });

  test("a photo with no loaded picture is not named and the page is marked with no photo", async () => {
    reduceMotion(false);
    const seen = stubViewerTransition();
    const photoTile = tile();
    photoTile.append(unloaded());
    const slide = viewer(openPhoto(unloaded()));
    photoSwap("/a", "close", () => {});
    expect(seen).toEqual([{ slide: "", ratio: "", mark: "" }]);
    expect(slide.hasAttribute("data-vt")).toBe(false);
    expect(document.documentElement.getAttribute("data-vt-photo")).toBe("");
    await new Promise((r) => setTimeout(r));
    expect(document.documentElement.hasAttribute("data-vt-photo")).toBe(false);
  });
});

describe("a press while the viewer grows", () => {
  /** Opens a viewer that holds this button, with the press landing over it. */
  function openOver(button: HTMLElement) {
    reduceMotion(false);
    vi.spyOn(tile(), "getBoundingClientRect").mockReturnValue(new DOMRect(100, 100, 80, 80));
    const calls: string[] = [];
    let end = (): void => {};
    const finished = new Promise<void>((resolve) => {
      end = resolve;
    });
    (document as Doc).startViewTransition = (apply: () => void) => {
      apply();
      return { ready: Promise.resolve(), finished, skipTransition: () => calls.push("skip") };
    };
    button.addEventListener("click", () => calls.push("click"));
    const find = vi.spyOn(document, "elementFromPoint").mockReturnValue(button);
    photoSwap("/a", "open", () => document.body.append(button));
    async function finish(): Promise<void> {
      end();
      await new Promise((resolve) => setTimeout(resolve));
      find.mockRestore();
    }
    return { calls, finish };
  }

  interface Press {
    clientX: number;
    clientY: number;
    /** How long after the opening. */
    afterMs?: number;
  }

  function pressRoot(press: Press = { clientX: 300, clientY: 300 }): void {
    const event = new MouseEvent("click", { bubbles: true, ...press });
    const timeStamp = performance.now() + (press.afterMs ?? 0);
    Object.defineProperty(event, "timeStamp", { value: timeStamp });
    document.documentElement.dispatchEvent(event);
  }

  function playButton(): HTMLElement {
    const button = document.createElement("button");
    button.dataset.playVideo = "";
    return button;
  }

  test("reaches a video's play button, once the growing has ended", async () => {
    const { calls, finish } = openOver(playButton());
    pressRoot();
    expect(calls).toEqual(["skip", "click"]);
    await finish();
    pressRoot();
    expect(calls).toEqual(["skip", "click"]);
  });

  test("does nothing when it is the second tap of a double tap on the tile", async () => {
    const { calls, finish } = openOver(playButton());
    pressRoot({ clientX: 140, clientY: 140, afterMs: 200 });
    // A finger does not land on the same spot twice.
    pressRoot({ clientX: 190, clientY: 140, afterMs: 200 });
    expect(calls).toEqual([]);
    await finish();
  });

  test("reaches the play button over the tile once it is too late for a double tap", async () => {
    const { calls, finish } = openOver(playButton());
    pressRoot({ clientX: 140, clientY: 140, afterMs: 700 });
    expect(calls).toEqual(["skip", "click"]);
    await finish();
  });

  test("reaches no other button", async () => {
    const { calls, finish } = openOver(document.createElement("button"));
    pressRoot();
    expect(calls).toEqual(["skip"]);
    await finish();
  });
});

describe("Members from a scrolled album page", () => {
  /** Records window.scrollTo calls; restores the real one when `run` returns. */
  function recordScroll(run: () => void): number[][] {
    const calls: number[][] = [];
    const real = Object.getOwnPropertyDescriptor(window, "scrollTo");
    Object.defineProperty(window, "scrollTo", {
      value: (...args: number[]) => calls.push(args),
      configurable: true,
    });
    try {
      run();
    } finally {
      if (real) Object.defineProperty(window, "scrollTo", real);
    }
    return calls;
  }

  test("opens at the top, not at the album's scroll", () => {
    reduceMotion(false);
    Object.defineProperty(window, "scrollY", { value: 132, configurable: true });
    const members: AppPage = { route: "album", params: { id: "a1" } };
    let applied = 0;
    const scrolls = recordScroll(() =>
      albumSwap(page, members, () => {
        applied += 1;
      }),
    );
    expect(applied).toBe(1);
    expect(scrolls).toEqual([[0, 0]]);
  });

  test("other page moves keep the scroll", () => {
    reduceMotion(false);
    const members: AppPage = { route: "album", params: { id: "a1" } };
    let applied = 0;
    function apply() {
      applied += 1;
    }
    const scrolls = recordScroll(() => {
      albumSwap(members, grid, apply);
      albumSwap(grid, grid, apply);
    });
    expect(applied).toBe(2);
    expect(scrolls).toEqual([]);
  });
});

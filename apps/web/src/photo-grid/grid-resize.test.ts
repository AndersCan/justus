// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { prefs, prefsActor } from "../machines/prefs-machine";
import type { GridStepAsk } from "./grid-pinch";
import { movingRange, scrollToHold, stepGrid, tileAt, type TileRect } from "./grid-resize";

type Doc = { startViewTransition?: unknown };

interface BoxSize {
  left?: number;
  width?: number;
  height?: number;
}

/** A box on screen, its top edge at `top`; 100 by 100 unless sized. */
function box(top: number, size: BoxSize = {}): DOMRect {
  return new DOMRect(size.left ?? 0, top, size.width ?? 100, size.height ?? 100);
}

interface PlacedOptions {
  rect: () => DOMRect;
}

/** An element whose box is `rect()`; happy-dom lays nothing out. */
function placed(element: HTMLElement, options: PlacedOptions): HTMLElement {
  element.getBoundingClientRect = options.rect;
  return element;
}

function currentDensity() {
  return prefsActor.snapshot().context.density;
}

function reduceMotion(isReduced: boolean) {
  window.matchMedia = (() => ({ matches: isReduced })) as never;
}

function noTransitions() {
  reduceMotion(false);
  delete (document as Doc).startViewTransition;
}

/** Names as they stand now, by `data-motion-key`; "" where none is set. */
function namesNow(): Record<string, string> {
  const names: Record<string, string> = {};
  for (const element of document.querySelectorAll<HTMLElement>("[data-motion-key]")) {
    names[element.dataset.motionKey ?? ""] = element.style.getPropertyValue("view-transition-name");
  }
  return names;
}

function allUnnamed(): boolean {
  return Object.values(namesNow()).every((name) => name === "");
}

interface Run {
  draw: () => void;
  finish: (error?: Error) => void;
  /** The names as they were when the transition started. */
  names: Record<string, string>;
}

/** Transitions the test settles by hand; `draw` is when the old page is drawn. */
function manualTransitions() {
  const runs: Run[] = [];
  const start = vi.fn((draw: () => void) => {
    let resolve: () => void = () => {};
    let reject: (error: Error) => void = () => {};
    const finished = new Promise<void>((fulfil, refuse) => {
      resolve = fulfil;
      reject = refuse;
    });
    runs.push({
      draw,
      finish: (error) => (error ? reject(error) : resolve()),
      names: namesNow(),
    });
    return { ready: Promise.resolve(), finished, skipTransition: () => {} };
  });
  (document as Doc).startViewTransition = start;
  return { start, runs };
}

/**
 * The grid at comfortable density, with photo `photoA` where the pinch is. Only `photoA` moves when the
 * density changes: it is 200 tall and at top 100 at comfortable, 100 tall and at top 500 at compact.
 */
function fixture() {
  const grid = document.createElement("section");
  const heading = placed(document.createElement("h3"), {
    rect: () => box(0, { width: 300, height: 40 }),
  });
  const photoA = placed(document.createElement("figure"), {
    rect: () => (currentDensity() === "comfortable" ? box(100, { height: 200 }) : box(500)),
  });
  const photoB = placed(document.createElement("figure"), {
    rect: () => box(320, { left: 110 }),
  });
  const farPhoto = placed(document.createElement("figure"), { rect: () => box(2500) });
  const farHeading = placed(document.createElement("h3"), {
    rect: () => box(2600, { width: 300, height: 40 }),
  });
  const gridItems = [
    ["h1", heading],
    ["a", photoA],
    ["b", photoB],
    ["c", farPhoto],
    ["h2", farHeading],
  ] as const;
  for (const [key, element] of gridItems) {
    element.dataset.motionKey = key;
    if (element.tagName === "FIGURE") element.dataset.photoTile = "";
    grid.append(element);
  }
  document.body.append(grid);
  return { grid, photoA };
}

/** A pinch to smaller photos, over the point (50, 200): photo `a` of the fixture. */
function pinchOn(grid: HTMLElement): GridStepAsk {
  return { grid, step: "smaller", at: { x: 50, y: 200 } };
}

function settle(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

/** happy-dom's WheelEvent leaves out the keys held down. */
function ctrlWheel(): Event {
  const event = new WheelEvent("wheel", { cancelable: true });
  Object.defineProperty(event, "ctrlKey", { value: true });
  return event;
}

function dispatchedPrevented(event: Event): boolean {
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

beforeEach(() => {
  prefs.setDensity("comfortable");
  Object.defineProperty(window, "innerHeight", { value: 800, configurable: true });
});

afterEach(() => {
  delete (document as Doc).startViewTransition;
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe("tileAt", () => {
  const tiles: TileRect[] = [
    { top: 0, left: 0, width: 100, height: 100 },
    { top: 0, left: 100, width: 100, height: 100 },
  ];

  test("the tile the point is on", () => {
    expect(tileAt(tiles, { x: 150, y: 50 })).toBe(1);
    expect(tileAt(tiles, { x: 99, y: 50 })).toBe(0);
  });

  test("else the tile nearest in a straight line to its edge", () => {
    expect(tileAt(tiles, { x: 250, y: 50 })).toBe(1);
    expect(tileAt(tiles, { x: -30, y: -40 })).toBe(0);
    // 30 across and 50 down from tile 1 (58.3); 130 across and 50 down from tile 0.
    expect(tileAt(tiles, { x: 230, y: 150 })).toBe(1);
  });

  test("no tiles -> undefined", () => {
    expect(tileAt([], { x: 0, y: 0 })).toBeUndefined();
  });
});

describe("scrollToHold", () => {
  test("the spot of the photo under the point stays under it", () => {
    const hold = {
      before: box(100, { height: 200 }),
      after: box(500),
      at: { x: 0, y: 200 },
    };
    // Half way down before (share 0.5) is 550 after; 550 - 200.
    expect(scrollToHold(hold)).toBe(350);
  });

  test("a point above the photo uses the share 0: its top edge", () => {
    const hold = {
      before: box(100, { height: 200 }),
      after: box(500),
      at: { x: 0, y: 50 },
    };
    expect(scrollToHold(hold)).toBe(400);
  });

  test("a point below the photo uses the share 1: its bottom edge", () => {
    const hold = {
      before: box(100, { height: 200 }),
      after: box(500),
      at: { x: 0, y: 350 },
    };
    // From 300 to 600.
    expect(scrollToHold(hold)).toBe(300);
  });

  test("a photo of no height has share 0", () => {
    const hold = {
      before: box(100, { height: 0 }),
      after: box(500),
      at: { x: 0, y: 200 },
    };
    expect(scrollToHold(hold)).toBe(400);
  });
});

describe("movingRange", () => {
  test("bigger: the whole screen", () => {
    expect(movingRange({ step: "bigger", at: { x: 0, y: 300 }, screenHeight: 800 })).toEqual({
      top: 0,
      bottom: 800,
    });
  });

  test("smaller: up to 3 screens' worth above and below the point", () => {
    // 300 - 300 * 3 and 300 + 500 * 3.
    expect(movingRange({ step: "smaller", at: { x: 0, y: 300 }, screenHeight: 800 })).toEqual({
      top: -600,
      bottom: 1800,
    });
  });
});

describe("stepGrid without view transitions", () => {
  test("changes the density at once and scrolls by the held photo's move", () => {
    noTransitions();
    const { grid } = fixture();
    const scrollBy = vi.spyOn(window, "scrollBy").mockImplementation(() => {});
    expect(stepGrid(pinchOn(grid))).toBe(true);
    expect(currentDensity()).toBe("compact");
    expect(scrollBy.mock.calls).toEqual([[0, 350]]);
    expect(allUnnamed()).toBe(true);
  });

  test("no photo under the point -> changes, no scroll", () => {
    noTransitions();
    const grid = document.createElement("section");
    document.body.append(grid);
    const scrollBy = vi.spyOn(window, "scrollBy").mockImplementation(() => {});
    expect(stepGrid(pinchOn(grid))).toBe(true);
    expect(currentDensity()).toBe("compact");
    expect(scrollBy).not.toHaveBeenCalled();
  });

  test("the held photo taken off the page -> no scroll", () => {
    noTransitions();
    const { grid, photoA } = fixture();
    vi.spyOn(prefs, "setDensity").mockImplementation(() => {
      photoA.remove();
    });
    const scrollBy = vi.spyOn(window, "scrollBy").mockImplementation(() => {});
    expect(stepGrid(pinchOn(grid))).toBe(true);
    expect(scrollBy).not.toHaveBeenCalled();
  });
});

describe("stepGrid with view transitions", () => {
  test("names the photos and headings in reach, each once, and no others", async () => {
    reduceMotion(false);
    const { runs } = manualTransitions();
    const { grid } = fixture();
    expect(stepGrid(pinchOn(grid))).toBe(true);
    expect(runs[0].names).toEqual({ h1: "grid-0", a: "grid-1", b: "grid-2", c: "", h2: "" });
    runs[0].finish(new Error("skipped"));
    await settle();
  });

  test("while it moves: listeners on, a second step refused; the scroll follows the draw", async () => {
    reduceMotion(false);
    const { start, runs } = manualTransitions();
    const { grid } = fixture();
    const scrollBy = vi.spyOn(window, "scrollBy").mockImplementation(() => {});
    expect(stepGrid(pinchOn(grid))).toBe(true);
    expect(stepGrid(pinchOn(grid))).toBe(false);
    expect(start).toHaveBeenCalledTimes(1);

    const pinch = ctrlWheel();
    const plain = new WheelEvent("wheel", { cancelable: true });
    expect(dispatchedPrevented(pinch)).toBe(true);
    expect(dispatchedPrevented(plain)).toBe(false);
    expect(dispatchedPrevented(new Event("gesturestart", { cancelable: true }))).toBe(true);
    expect(dispatchedPrevented(new Event("gesturechange", { cancelable: true }))).toBe(true);

    runs[0].draw();
    expect(currentDensity()).toBe("compact");
    expect(scrollBy.mock.calls).toEqual([[0, 350]]);

    runs[0].finish();
    await settle();
  });

  test("fulfilled: names and listeners gone, then the next step is taken", async () => {
    reduceMotion(false);
    const { start, runs } = manualTransitions();
    const { grid } = fixture();
    vi.spyOn(window, "scrollBy").mockImplementation(() => {});
    stepGrid(pinchOn(grid));
    runs[0].draw();
    runs[0].finish();
    await settle();

    expect(allUnnamed()).toBe(true);
    const pinch = ctrlWheel();
    expect(dispatchedPrevented(pinch)).toBe(false);
    expect(dispatchedPrevented(new Event("gesturestart", { cancelable: true }))).toBe(false);

    expect(stepGrid(pinchOn(grid))).toBe(true);
    expect(start).toHaveBeenCalledTimes(2);
    runs[1].draw();
    expect(currentDensity()).toBe("dense");
    runs[1].finish();
    await settle();
  });

  test("rejected: names and listeners gone, then the next step is taken", async () => {
    reduceMotion(false);
    const { start, runs } = manualTransitions();
    const { grid } = fixture();
    vi.spyOn(window, "scrollBy").mockImplementation(() => {});
    stepGrid(pinchOn(grid));
    runs[0].finish(new Error("skipped"));
    await settle();

    expect(allUnnamed()).toBe(true);
    expect(dispatchedPrevented(new Event("gesturechange", { cancelable: true }))).toBe(false);

    expect(stepGrid(pinchOn(grid))).toBe(true);
    expect(start).toHaveBeenCalledTimes(2);
    runs[1].draw();
    runs[1].finish();
    await settle();
  });

  test("the smallest size -> the calendar comes next, and the size is kept", async () => {
    reduceMotion(false);
    prefs.setDensity("dense");
    const { start, runs } = manualTransitions();
    const { grid } = fixture();
    vi.spyOn(window, "scrollBy").mockImplementation(() => {});
    expect(stepGrid(pinchOn(grid))).toBe(true);
    expect(start).toHaveBeenCalledTimes(1);
    runs[0].draw();
    expect(prefsActor.snapshot().context).toMatchObject({ calendar: "month", density: "dense" });
    runs[0].finish();
    await settle();
    prefs.leaveCalendar();
  });

  test("past the last calendar nothing comes -> true, nothing changes", () => {
    noTransitions();
    prefs.setZoom("years");
    const { grid } = fixture();
    const scrollBy = vi.spyOn(window, "scrollBy").mockImplementation(() => {});
    expect(stepGrid(pinchOn(grid))).toBe(true);
    expect(prefsActor.snapshot().context).toMatchObject({
      calendar: "years",
      density: "comfortable",
    });
    expect(scrollBy).not.toHaveBeenCalled();
    expect(allUnnamed()).toBe(true);
    prefs.leaveCalendar();
  });
});

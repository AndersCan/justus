// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test } from "vite-plus/test";
import { prefs, prefsActor } from "../machines/prefs-machine";
import { arePhotosMoving } from "../photo-grid/move-photos";
import { openDay } from "./open-day";

interface OpenDayRun {
  draw: () => void | Promise<void>;
  finish: () => void;
}

interface OpenDayBoxOptions {
  height?: number;
}

/** What a tile was asked to do: each scroll and focus, with its options. */
interface OpenDayLog {
  scrolls: unknown[];
  focuses: unknown[];
}

/** A box on screen, its top edge at `top`; 100 tall unless sized. */
function openDayBox(top: number, options: OpenDayBoxOptions = {}): DOMRect {
  return new DOMRect(0, top, 300, options.height ?? 100);
}

/** An element whose box is `rect`; happy-dom lays nothing out. */
function openDayPlaced<T extends HTMLElement>(element: T, rect: DOMRect): T {
  element.getBoundingClientRect = () => rect;
  return element;
}

/** Records the scrolls and focuses asked of `element`. */
function openDayTrack(element: HTMLElement): OpenDayLog {
  const log: OpenDayLog = { scrolls: [], focuses: [] };
  element.scrollIntoView = (options?: unknown) => {
    log.scrolls.push(options);
  };
  element.focus = (options?: unknown) => {
    log.focuses.push(options);
  };
  return log;
}

function openDayReduceMotion(isReduced: boolean) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: () => ({ matches: isReduced }),
  });
}

/** Transitions the test settles by hand; `draw` is when the new page is drawn. */
function openDayTransitions() {
  const runs: OpenDayRun[] = [];
  const starts: string[] = [];
  function start(draw: () => void | Promise<void>) {
    starts.push("started");
    let resolve: () => void = () => {};
    const finished = new Promise<void>((fulfil) => {
      resolve = fulfil;
    });
    runs.push({ draw, finish: () => resolve() });
    return { ready: Promise.resolve(), finished, skipTransition: () => {} };
  }
  openDayReduceMotion(false);
  Object.defineProperty(document, "startViewTransition", { configurable: true, value: start });
  return { starts, runs };
}

function openDaySettle(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

/**
 * A grid with a heading and photo `first` in reach of the screen, photo `far` out of it, and photo `second`
 * of another day. Two of the photos are taken on 2026-05-01; `square` is that day's calendar square, not a tile.
 */
function openDayFixture() {
  const root = document.createElement("section");
  root.dataset.albumPhotos = "";
  const heading = openDayPlaced(document.createElement("h2"), openDayBox(0, { height: 40 }));
  heading.dataset.motionKey = "group:May";
  const first = openDayPlaced(document.createElement("figure"), openDayBox(100));
  first.dataset.motionKey = "first";
  first.dataset.photoTile = "first";
  first.dataset.day = "2026-05-01";
  const second = openDayPlaced(document.createElement("figure"), openDayBox(300));
  second.dataset.motionKey = "second";
  second.dataset.photoTile = "second";
  second.dataset.day = "2026-05-02";
  const far = openDayPlaced(document.createElement("figure"), openDayBox(2500));
  far.dataset.motionKey = "far";
  far.dataset.photoTile = "far";
  far.dataset.day = "2026-05-01";
  const square = openDayPlaced(document.createElement("button"), openDayBox(40));
  square.dataset.day = "2026-05-01";
  root.append(heading, first, second, far, square);
  document.body.append(root);
  return {
    root,
    square,
    first: openDayTrack(first),
    second: openDayTrack(second),
    far: openDayTrack(far),
  };
}

function openDayNames(root: HTMLElement): Record<string, string> {
  const names: Record<string, string> = {};
  for (const element of root.querySelectorAll<HTMLElement>("[data-motion-key]")) {
    names[element.dataset.motionKey ?? ""] = element.style.getPropertyValue("view-transition-name");
  }
  return names;
}

beforeEach(() => {
  localStorage.clear();
  prefs.setZoom("month");
  Object.defineProperty(window, "innerHeight", { value: 800, configurable: true });
});

afterEach(() => {
  document.body.innerHTML = "";
  Reflect.deleteProperty(document, "startViewTransition");
});

describe("openDay", () => {
  test("moves the photos and headings on the whole screen, and no others", () => {
    const { starts, runs } = openDayTransitions();
    const { root, square } = openDayFixture();
    openDay("2026-05-01", square);
    expect({ started: starts.length, names: openDayNames(root) }).toEqual({
      started: 1,
      names: { "group:May": "grid-0", first: "grid-1", second: "grid-2", far: "" },
    });
    runs[0].finish();
  });

  test("shows the photos by date taken, and leaves the calendar without saving the sort", async () => {
    const { runs } = openDayTransitions();
    const { square } = openDayFixture();
    openDay("2026-05-01", square);
    await runs[0].draw();
    expect({
      sort: prefsActor.snapshot().context.sort,
      isCalendar: prefsActor.snapshot().context.isCalendar,
    }).toEqual({ sort: "taken", isCalendar: false });
    expect(localStorage.getItem("justus:photo-sort")).toBeNull();
    runs[0].finish();
    await openDaySettle();
  });

  test("holds the first photo of the day in page order, centred and focused without a scroll, and says the date", async () => {
    const { runs } = openDayTransitions();
    const { square, first, far } = openDayFixture();
    openDay("2026-05-01", square);
    await runs[0].draw();
    expect({ scrolls: first.scrolls, focuses: first.focuses, later: far.scrolls.length }).toEqual({
      scrolls: [{ block: "center" }],
      focuses: [{ preventScroll: true }],
      later: 0,
    });
    expect(document.querySelector(".justus-toast")?.textContent?.trim()).toBe("May 1, 2026");
    runs[0].finish();
    await openDaySettle();
  });

  test("no photo of the day -> the view changes, but nothing scrolls or is focused", async () => {
    const { runs } = openDayTransitions();
    const { square, first, second, far } = openDayFixture();
    square.dataset.day = "2026-06-09";
    openDay("2026-06-09", square);
    await runs[0].draw();
    expect({
      isCalendar: prefsActor.snapshot().context.isCalendar,
      scrolls: [first, second, far].map((tile) => tile.scrolls.length),
      focuses: [first, second, far].map((tile) => tile.focuses.length),
    }).toEqual({ isCalendar: false, scrolls: [0, 0, 0], focuses: [0, 0, 0] });
    runs[0].finish();
    await openDaySettle();
  });

  test("while photos move, nothing happens: the second call is dropped", async () => {
    const { starts, runs } = openDayTransitions();
    const { square, first, second } = openDayFixture();
    openDay("2026-05-01", square);
    expect(arePhotosMoving()).toBe(true);
    openDay("2026-05-02", square);
    await runs[0].draw();
    expect({
      started: starts.length,
      firstScrolls: first.scrolls.length,
      secondScrolls: second.scrolls.length,
    }).toEqual({ started: 1, firstScrolls: 1, secondScrolls: 0 });
    runs[0].finish();
    await openDaySettle();
  });
});

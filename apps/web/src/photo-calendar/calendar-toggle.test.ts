// @vitest-environment happy-dom
import { render } from "lit-html";
import { afterEach, beforeEach, describe, expect, test } from "vite-plus/test";
import { prefs, prefsActor } from "../machines/prefs-machine";
import { movePhotos } from "../photo-grid/move-photos";
import { calendarButton, toggleCalendar } from "./calendar-toggle";

interface ToggleRun {
  draw: () => void | Promise<void>;
  finish: () => void;
}

interface ToggleBoxOptions {
  height?: number;
}

/** A photo box on screen, its top edge at `top`, 1000 wide so that the centre of the screen is on it. */
function toggleBox(top: number, options: ToggleBoxOptions = {}): DOMRect {
  return new DOMRect(0, top, 1000, options.height ?? 100);
}

interface TogglePlacedOptions {
  rect: () => DOMRect;
}

/** An element whose box is `options.rect()`; happy-dom lays nothing out. */
function togglePlaced<T extends HTMLElement>(element: T, options: TogglePlacedOptions): T {
  element.getBoundingClientRect = options.rect;
  return element;
}

function toggleReduceMotion(isReduced: boolean) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: () => ({ matches: isReduced }),
  });
}

function toggleNoTransitions() {
  toggleReduceMotion(false);
  Reflect.deleteProperty(document, "startViewTransition");
}

/** Transitions the test settles by hand; `draw` is when the new page is drawn. */
function toggleTransitions() {
  const runs: ToggleRun[] = [];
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
  toggleReduceMotion(false);
  Object.defineProperty(document, "startViewTransition", { configurable: true, value: start });
  return { starts, runs };
}

function toggleSettle(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

/**
 * The album photos, scrolled: a photo `old` above the screen comes first in the page, then photo `held`. The
 * held photo is 200 tall on the photos and 100 tall on the calendar, so the scroll that holds it is known.
 */
function toggleFixture() {
  const grid = document.createElement("section");
  grid.dataset.albumPhotos = "";
  const old = togglePlaced(document.createElement("figure"), { rect: () => toggleBox(-500) });
  old.dataset.photoTile = "old";
  const held = togglePlaced(document.createElement("figure"), {
    rect: () =>
      prefsActor.snapshot().context.calendar !== undefined
        ? toggleBox(100, { height: 100 })
        : toggleBox(300, { height: 200 }),
  });
  held.dataset.photoTile = "held";
  grid.append(old, held);
  document.body.append(grid);
  return { grid, old, held };
}

/** Records the scrolls the page is asked for, in place of the window's own. */
function toggleRecordScrolls(): number[][] {
  const scrolls: number[][] = [];
  Object.defineProperty(window, "scrollBy", {
    configurable: true,
    value: (...delta: number[]) => {
      scrolls.push(delta);
    },
  });
  return scrolls;
}

beforeEach(() => {
  localStorage.clear();
  prefs.setZoom("compact");
  Object.defineProperty(window, "innerHeight", { value: 800, configurable: true });
  Object.defineProperty(window, "innerWidth", { value: 1000, configurable: true });
  toggleNoTransitions();
});

afterEach(() => {
  document.body.innerHTML = "";
  Reflect.deleteProperty(document, "startViewTransition");
});

describe("toggleCalendar", () => {
  test("from the photos it shows the calendar, and keeps the size", () => {
    toggleFixture();
    toggleCalendar();
    expect(prefsActor.snapshot().context).toMatchObject({ calendar: "month", density: "compact" });
  });

  test("from the calendar it shows the photos at the saved size", () => {
    toggleFixture();
    prefs.setZoom("dense");
    prefs.setZoom("month");
    toggleCalendar();
    expect(prefsActor.snapshot().context).toMatchObject({ calendar: undefined, density: "dense" });
  });

  test("no album photos on the page -> nothing changes", () => {
    toggleCalendar();
    expect(prefsActor.snapshot().context.calendar).toBeUndefined();
  });

  test("while photos move -> nothing changes, and no second move starts", async () => {
    const { starts, runs } = toggleTransitions();
    const { grid } = toggleFixture();
    movePhotos({ root: grid, range: { top: 0, bottom: 800 }, apply: () => {} });
    toggleCalendar();
    expect({
      started: starts.length,
      calendar: prefsActor.snapshot().context.calendar,
    }).toEqual({ started: 1, calendar: undefined });
    runs[0].finish();
    await toggleSettle();
  });

  test("scrolled down, the photo in the middle of the screen stays there", () => {
    const scrolls = toggleRecordScrolls();
    toggleFixture();
    toggleCalendar();
    /* The held photo's spot at the middle, 400, is 100 down its 200-tall box: share 0.5. On the calendar its
     * box is at 100, 100 tall: 100 + 50 - 400. */
    expect(scrolls).toEqual([[0, -250]]);
  });

  test("at the top of the page it does not scroll", () => {
    const scrolls = toggleRecordScrolls();
    const { old } = toggleFixture();
    togglePlaced(old, { rect: () => toggleBox(100) });
    toggleCalendar();
    expect(scrolls).toEqual([]);
  });
});

describe("calendarButton", () => {
  test("aria-pressed is false while the photos show", () => {
    const container = document.createElement("div");
    render(calendarButton(false), container);
    expect(container.querySelector("button")?.getAttribute("aria-pressed")).toBe("false");
  });

  test("aria-pressed is true while the calendar shows", () => {
    const container = document.createElement("div");
    render(calendarButton(true), container);
    expect(container.querySelector("button")?.getAttribute("aria-pressed")).toBe("true");
  });

  test("a click on the button toggles the calendar", () => {
    toggleFixture();
    const container = document.createElement("div");
    document.body.append(container);
    render(calendarButton(false), container);
    container.querySelector<HTMLButtonElement>("button")?.click();
    expect(prefsActor.snapshot().context.calendar).toBe("month");
  });
});

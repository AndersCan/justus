// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import {
  aboveScreen,
  keepPageStill,
  letPageGo,
  letPageGoForNewPage,
  letPageMove,
  movePage,
  pageScroll,
  scrollPageTo,
} from "./still-page";

const SCREEN_PX = 800;

let isPhone: boolean;
let scrollY: number;
let pageHeight: number;
let shell: HTMLElement;

const restores: (() => void)[] = [];

/** Puts these in the place of the object's own until the test ends. */
function fake(target: object, properties: PropertyDescriptorMap): void {
  for (const [name, property] of Object.entries(properties)) {
    const own = Object.getOwnPropertyDescriptor(target, name);
    Object.defineProperty(target, name, { configurable: true, ...property });
    restores.push(() => {
      if (own === undefined) Reflect.deleteProperty(target, name);
      else Object.defineProperty(target, name, own);
    });
  }
}

function scrollTo(place: ScrollToOptions): void {
  scrollY = place.top ?? 0;
}

function nextStep() {
  return new Promise((resolve) => setTimeout(resolve));
}

function heldAt() {
  return shell.style.position === "fixed" ? shell.style.top : "free";
}

beforeEach(() => {
  isPhone = true;
  scrollY = 1200;
  pageHeight = 3000;
  shell = document.body.appendChild(document.createElement("div"));
  shell.setAttribute("data-app-shell", "");
  fake(shell, { offsetHeight: { get: () => pageHeight } });
  fake(document.documentElement, { clientHeight: { get: () => SCREEN_PX } });
  fake(window, {
    scrollY: { get: () => scrollY },
    matchMedia: { value: () => ({ matches: isPhone }) },
    scrollTo: { value: scrollTo },
  });
});

afterEach(() => {
  letPageGo();
  for (const restore of restores.splice(0)) restore();
  document.body.replaceChildren();
});

describe("still page", () => {
  it("stays where it was behind a sheet, and has its scroll back after", async () => {
    const sheet = {};
    keepPageStill(sheet);
    // Out of the flow, the page leaves the browser nothing to scroll.
    scrollY = 0;
    const behind = { place: heldAt(), scroll: pageScroll() };
    letPageMove(sheet);
    await nextStep();
    expect({ behind, after: heldAt(), scrollY }).toEqual({
      behind: { place: "-1200px", scroll: 1200 },
      after: "free",
      scrollY: 1200,
    });
  });

  it("stays held when a sheet on top closes, and when another sheet takes the place of one", async () => {
    const [first, onTop, next] = [{}, {}, {}];
    keepPageStill(first);
    scrollY = 0;
    keepPageStill(onTop);
    letPageMove(onTop);
    await nextStep();
    const underOne = heldAt();
    letPageMove(first);
    keepPageStill(next);
    await nextStep();
    const underNext = heldAt();
    letPageMove(next);
    await nextStep();
    expect({ underOne, underNext, after: heldAt(), scrollY }).toEqual({
      underOne: "-1200px",
      underNext: "-1200px",
      after: "free",
      scrollY: 1200,
    });
  });

  it("keeps a move made meanwhile, as when photos land above", async () => {
    const sheet = {};
    keepPageStill(sheet);
    scrollY = 0;
    movePage(150);
    const behind = heldAt();
    letPageMove(sheet);
    await nextStep();
    expect({ behind, scrollY }).toEqual({ behind: "-1350px", scrollY: 1350 });
  });

  it("shows the end of a page that got too short", async () => {
    const sheet = {};
    keepPageStill(sheet);
    scrollY = 0;
    pageHeight = 1500;
    letPageMove(sheet);
    await nextStep();
    expect(scrollY).toBe(700);
  });

  it("holds a page that the iPhone's bounce had pulled above the top at the top", () => {
    scrollY = -40;
    keepPageStill({});
    expect({ scroll: pageScroll(), above: aboveScreen(), place: heldAt() }).toEqual({
      scroll: 0,
      above: 0,
      place: "0px",
    });
  });

  it("never moves a held page above its top", () => {
    scrollY = 100;
    keepPageStill({});
    movePage(-500);
    expect({ scroll: pageScroll(), place: heldAt() }).toEqual({ scroll: 0, place: "0px" });
  });

  it("does not hold a page that is not there, and leaves it where it is", () => {
    shell.remove();
    keepPageStill({});
    expect({ scrollY, place: heldAt(), scroll: pageScroll() }).toEqual({
      scrollY: 1200,
      place: "free",
      scroll: 1200,
    });
  });

  it("stands where it was until it is placed again, when photos above went and it got too short", () => {
    keepPageStill({});
    scrollY = 0;
    pageHeight = 1500;
    const unplaced = { place: heldAt(), above: aboveScreen(), scroll: pageScroll() };
    movePage(-500);
    expect({ unplaced, place: heldAt(), above: aboveScreen() }).toEqual({
      unplaced: { place: "-1200px", above: 1200, scroll: 1200 },
      place: "-700px",
      above: 700,
    });
  });

  it("goes where the page that comes was, when the sheet opens before that page does", async () => {
    const sheet = {};
    keepPageStill(sheet);
    scrollY = 0;
    scrollPageTo(300);
    const behind = heldAt();
    letPageMove(sheet);
    await nextStep();
    expect({ behind, scrollY }).toEqual({ behind: "-300px", scrollY: 300 });
  });

  it("lets go at once when the page changes, and a sheet that closes later moves nothing", async () => {
    const sheet = {};
    keepPageStill(sheet);
    scrollY = 0;
    letPageGo();
    const atOnce = { place: heldAt(), scrollY };
    scrollY = 40;
    letPageMove(sheet);
    await nextStep();
    expect({ atOnce, scrollY }).toEqual({ atOnce: { place: "free", scrollY: 1200 }, scrollY: 40 });
  });

  it("starts at the top when the page changes, instead of where the old page was held", () => {
    keepPageStill({});
    scrollY = 0;
    scrollPageTo(800);
    letPageGoForNewPage();
    expect({ place: heldAt(), scrollY }).toEqual({ place: "free", scrollY: 0 });
  });

  it("holds from the top when the page was scrolled above it", () => {
    scrollY = -30;
    keepPageStill({});
    expect({ place: heldAt(), scroll: pageScroll(), above: aboveScreen() }).toEqual({
      place: "0px",
      scroll: 0,
      above: 0,
    });
  });

  it("does not move the page above its top when it is scrolled up past the start", () => {
    keepPageStill({});
    scrollY = 0;
    scrollPageTo(1200);
    movePage(-5000);
    expect({ place: heldAt(), scroll: pageScroll(), above: aboveScreen() }).toEqual({
      place: "0px",
      scroll: 0,
      above: 0,
    });
  });

  it("does nothing without the app shell to hold", () => {
    shell.remove();
    keepPageStill({});
    expect({ scrollY, above: aboveScreen(), scroll: pageScroll() }).toEqual({
      scrollY: 1200,
      above: 0,
      scroll: 1200,
    });
  });

  it("is left alone on a wide screen or a computer", () => {
    isPhone = false;
    keepPageStill({});
    expect(heldAt()).toBe("free");
  });
});

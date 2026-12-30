// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { keepPageStill, letPageGo, letPageMove, movePage, pageScroll } from "./still-page";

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

  it("is left alone on a wide screen or a computer", () => {
    isPhone = false;
    keepPageStill({});
    expect(heldAt()).toBe("free");
  });
});

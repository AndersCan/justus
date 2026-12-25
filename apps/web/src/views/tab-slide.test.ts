// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import type { AppPage } from "../machines/router-machine";
import { tabSlide } from "./tab-slide";

const albums: AppPage = { route: "photoAlbums", params: {} };
const album: AppPage = { route: "photoAlbum", params: { id: "a1" } };
const sharing: AppPage = { route: "sharing", params: {} };
const settings: AppPage = { route: "settings", params: {} };
const help: AppPage = { route: "help", params: {} };
const welcome: AppPage = { route: "welcome", params: {} };

type Doc = { startViewTransition?: unknown };
const root = document.documentElement;
const direction = () => root.getAttribute("data-vt-page");
const settle = () => new Promise((done) => setTimeout(done));

let ends: (() => void)[] = [];
let skip = vi.fn();

function bar() {
  const el = document.createElement("nav");
  el.dataset.tabBar = "";
  el.innerHTML = `<a href="#s"><span>Settings</span></a>`;
  el.getBoundingClientRect = () => new DOMRect(0, 700, 390, 60);
  document.body.append(el);
  return el;
}

function reduceMotion(on: boolean) {
  window.matchMedia = (() => ({ matches: on })) as never;
}

beforeEach(() => {
  reduceMotion(false);
  skip = vi.fn();
  (document as Doc).startViewTransition = (apply: () => void) => {
    apply();
    const finished = new Promise<void>((end) => ends.push(end));
    return { ready: Promise.reject(new Error("skipped")), finished, skipTransition: skip };
  };
});

afterEach(async () => {
  for (const end of ends) end();
  await settle();
  ends = [];
  delete (document as Doc).startViewTransition;
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

test.each([
  ["a tab further right", albums, sharing, "left"],
  ["a tab further left", settings, sharing, "right"],
  ["another tab from inside an album", album, settings, "left"],
])("%s slides", async (_name, from, to, expected) => {
  bar();
  const apply = vi.fn();
  expect(tabSlide(from, to, apply)).toBe(true);
  expect(apply).toHaveBeenCalledTimes(1);
  expect(direction()).toBe(expected);
  ends[0]?.();
  await settle();
  expect(direction()).toBeNull();
});

test.each([
  ["a page of the same tab", albums, album],
  ["Help from Settings", settings, help],
  ["the welcome page", welcome, sharing],
  ["an unknown page", undefined, sharing],
])("%s is left to the plain swap", (_name, from, to) => {
  bar();
  const apply = vi.fn();
  expect(tabSlide(from, to, apply)).toBe(false);
  expect(apply).not.toHaveBeenCalled();
  expect(direction()).toBeNull();
});

test("no bar, a hidden bar, Reduce motion and no view transitions are left to the plain swap", () => {
  const apply = vi.fn();
  expect(tabSlide(albums, sharing, apply)).toBe(false);
  const el = bar();
  el.style.display = "none";
  expect(tabSlide(albums, sharing, apply)).toBe(false);
  el.style.display = "";
  reduceMotion(true);
  expect(tabSlide(albums, sharing, apply)).toBe(false);
  reduceMotion(false);
  delete (document as Doc).startViewTransition;
  expect(tabSlide(albums, sharing, apply)).toBe(false);
  expect(apply).not.toHaveBeenCalled();
});

test("a slide that was replaced does not clear the newer one", async () => {
  bar();
  tabSlide(albums, sharing, () => {});
  tabSlide(sharing, albums, () => {});
  ends[0]?.();
  await settle();
  expect(direction()).toBe("right");
});

test("a tap on a tab during the slide counts, a tap on the page does not", async () => {
  const el = bar();
  const tapped = vi.fn((event: Event) => event.preventDefault());
  el.querySelector("a")?.addEventListener("click", tapped);
  document.elementFromPoint = () => el.querySelector("span");
  const tapAt = (clientY: number) => root.dispatchEvent(new MouseEvent("click", { clientY }));

  tabSlide(albums, sharing, () => {});
  tapAt(300);
  expect(tapped).not.toHaveBeenCalled();
  expect(skip).not.toHaveBeenCalled();
  tapAt(720);
  expect(tapped).toHaveBeenCalledTimes(1);

  ends[0]?.();
  await settle();
  tapAt(720);
  expect(tapped).toHaveBeenCalledTimes(1);
});

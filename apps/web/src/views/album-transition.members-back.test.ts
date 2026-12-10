// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { albumSwap } from "./album-transition";
import type { AppPage } from "../machines/router-machine";

const page: AppPage = { route: "photoAlbum", params: { id: "a1" } };
const members: AppPage = { route: "album", params: { id: "a1" } };

type Doc = { startViewTransition?: unknown };

/** A window whose scroll position follows scrollTo, as a browser's does. */
function fakeScroll(start: number) {
  let y = start;
  Object.defineProperty(window, "scrollY", { get: () => y, configurable: true });
  vi.spyOn(window, "scrollTo").mockImplementation(((_x: number, top: number) => {
    y = top;
  }) as never);
  return () => y;
}

function reduceMotion(on: boolean) {
  window.matchMedia = (() => ({ matches: on })) as never;
}

afterEach(() => {
  delete (document as Doc).startViewTransition;
  vi.restoreAllMocks();
});

describe("Back from Members", () => {
  test("returns to the album at the scroll it was left at", () => {
    reduceMotion(true);
    const y = fakeScroll(500);
    albumSwap(page, members, () => {});
    expect(y()).toBe(0);
    albumSwap(members, page, () => {});
    expect(y()).toBe(500);
  });
});

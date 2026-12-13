// @vitest-environment happy-dom
import { afterEach, expect, test } from "vite-plus/test";
import { albumSwap } from "./album-transition";
import type { AppPage } from "../machines/router-machine";

const grid: AppPage = { route: "photoAlbums", params: {} };
const members: AppPage = { route: "album", params: { id: "a1" } };

const realScrollTo = Object.getOwnPropertyDescriptor(window, "scrollTo");

afterEach(() => {
  if (realScrollTo) Object.defineProperty(window, "scrollTo", realScrollTo);
});

/** Puts the window at `start`, with scrollTo moving it, and returns a reader for its position. */
function scrolledTo(start: number): () => number {
  let y = start;
  Object.defineProperty(window, "scrollY", { get: () => y, configurable: true });
  Object.defineProperty(window, "scrollTo", {
    value: (_x: number, top: number) => {
      y = top;
    },
    configurable: true,
  });
  return () => y;
}

test("Members opened from the Albums grid opens at its top", () => {
  const scrollY = scrolledTo(800);
  albumSwap(grid, members, () => {});
  expect(scrollY()).toBe(0);
});

import { describe, expect, test } from "vite-plus/test";
import { viewerBack } from "./viewer-back";

/** A history that, like a browser's, lands a step later than it was asked for. */
function fakeBrowser() {
  const entries: unknown[] = [{ from: "/albums" }];
  let index = 0;
  let isOpen = false;
  const layers: string[] = [];
  const steps: number[] = [];
  const back = viewerBack({
    history: {
      get state() {
        return entries[index];
      },
      pushState: (state: unknown) => {
        entries.splice(index + 1, entries.length, state);
        index += 1;
      },
      go: (delta = 0) => void steps.push(delta),
    },
    isViewerOpen: () => isOpen,
    closeViewer: () => setOpen(false),
    closeTopLayer: () => layers.pop() !== undefined,
  });
  function setOpen(next: boolean) {
    isOpen = next;
    back.matchHistory();
  }
  function move(delta: number) {
    index += delta;
    back.historyMoved();
  }
  /** Lands the steps the module asked for. */
  function land() {
    for (const delta of steps.splice(0)) {
      move(delta);
    }
  }
  return {
    layers,
    setOpen,
    move,
    land,
    isOpen: () => isOpen,
    at: () => index,
    length: () => entries.length,
    state: () => entries[index],
  };
}

describe("Back with a photo or video open", () => {
  test("closes the viewer and stays on the page's own entry", () => {
    const browser = fakeBrowser();
    browser.setOpen(true);
    expect(browser.at()).toBe(1);
    browser.move(-1);
    browser.land();
    expect(browser.isOpen()).toBe(false);
    expect(browser.at()).toBe(0);
    expect(browser.state()).toEqual({ from: "/albums" });
  });

  test("closes an open sheet first, then the viewer", () => {
    const browser = fakeBrowser();
    browser.setOpen(true);
    browser.layers.push("sheet");
    browser.move(-1);
    browser.land();
    expect(browser.isOpen()).toBe(true);
    expect(browser.at()).toBe(1);
    browser.move(-1);
    browser.land();
    expect(browser.isOpen()).toBe(false);
  });
});

describe("closing by other means than Back", () => {
  test("takes the entry out, so the next Back leaves the page", () => {
    const browser = fakeBrowser();
    browser.setOpen(true);
    browser.setOpen(false);
    browser.land();
    expect(browser.at()).toBe(0);
  });

  test("a photo opened before that step has landed stays open and has its entry", () => {
    const browser = fakeBrowser();
    browser.setOpen(true);
    browser.setOpen(false);
    browser.setOpen(true);
    browser.land();
    expect(browser.isOpen()).toBe(true);
    expect(browser.at()).toBe(1);
  });
});

test("Forward onto a closed viewer's entry comes back to the page", () => {
  const browser = fakeBrowser();
  browser.setOpen(true);
  browser.move(-1);
  browser.move(1);
  browser.land();
  expect(browser.isOpen()).toBe(false);
  expect(browser.at()).toBe(0);
});

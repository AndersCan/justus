import { describe, expect, test } from "vite-plus/test";
import { createPageHold } from "../machines/page-hold";
import { viewerBack } from "./viewer-back";

interface FakeBrowserOptions {
  /** The viewer is still open when the step that closes it lands. */
  isCloseAnimated?: boolean;
}

/**
 * A history that, like a browser's, lands a step later than it was asked for, keeps a scroll
 * restoration per entry, and on "auto" scrolls to where the entry was left, right after popstate.
 */
function fakeBrowser(options: FakeBrowserOptions = {}) {
  const entries: unknown[] = [{ from: "/albums" }];
  const restorations: ScrollRestoration[] = ["auto"];
  const leftAt: number[] = [0];
  let scrollY = 0;
  let index = 0;
  let isOpen = false;
  const layers: string[] = [];
  const steps: number[] = [];
  const later: (() => void)[] = [];
  const pageHold = createPageHold();
  function pushState(state: unknown) {
    leftAt[index] = scrollY;
    entries.splice(index + 1, entries.length, state);
    restorations.splice(index + 1, restorations.length, restorations[index] ?? "auto");
    index += 1;
  }
  const back = viewerBack({
    history: {
      get state() {
        return entries[index];
      },
      get scrollRestoration() {
        return restorations[index] ?? "auto";
      },
      set scrollRestoration(mode: ScrollRestoration) {
        restorations[index] = mode;
      },
      pushState,
      go: (delta = 0) => void steps.push(delta),
    },
    isViewerOpen: () => isOpen,
    closeViewer: () => {
      if (!options.isCloseAnimated) setOpen(false);
    },
    closeTopLayer: () => layers.pop() !== undefined,
    afterMove: (run) => void later.push(run),
    pageHold,
  });
  function setOpen(next: boolean) {
    isOpen = next;
    back.matchHistory();
  }
  function move(delta: number) {
    leftAt[index] = scrollY;
    index += delta;
    back.historyMoved();
    if (restorations[index] === "auto") scrollY = leftAt[index] ?? 0;
    runLater();
  }
  function runLater() {
    for (const run of later.splice(0)) {
      run();
    }
  }
  /** Lands the steps the module asked for. */
  function land() {
    for (const delta of steps.splice(0)) {
      move(delta);
    }
  }
  return {
    layers,
    setOpen: (next: boolean) => {
      setOpen(next);
      runLater();
    },
    move,
    land,
    openPage: (path: string) => pageHold.whenFree(() => pushState({ page: path })),
    isOpen: () => isOpen,
    at: () => index,
    length: () => entries.length,
    state: () => entries[index],
    scrollTo: (y: number) => {
      scrollY = y;
    },
    scrolledTo: () => scrollY,
    restoration: () => restorations[index],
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

describe("a page opened while the step that closes the viewer has not landed", () => {
  test("wins, and Back from it leads to the page the viewer was on", () => {
    const browser = fakeBrowser();
    browser.setOpen(true);
    browser.setOpen(false);
    browser.openPage("/sharing");
    browser.land();
    expect(browser.state()).toEqual({ page: "/sharing" });
    expect(browser.at()).toBe(1);
    browser.move(-1);
    browser.land();
    expect(browser.state()).toEqual({ from: "/albums" });
    expect(browser.restoration()).toBe("auto");
  });

  test("wins when Back closed a sheet and the viewer's entry is being put back", () => {
    const browser = fakeBrowser();
    browser.setOpen(true);
    browser.layers.push("sheet");
    browser.move(-1);
    browser.openPage("/sharing");
    browser.land();
    expect(browser.state()).toEqual({ page: "/sharing" });
    browser.setOpen(false);
    browser.openPage("/help");
    expect(browser.state()).toEqual({ page: "/help" });
  });

  test("wins over a photo opened in the same moment", () => {
    const browser = fakeBrowser();
    browser.setOpen(true);
    browser.setOpen(false);
    browser.setOpen(true);
    browser.openPage("/sharing");
    browser.land();
    expect(browser.state()).toEqual({ page: "/sharing" });
  });
});

describe("the page under the viewer keeps its place when photos landed meanwhile", () => {
  test("closed by its button or Escape", () => {
    const browser = fakeBrowser();
    browser.setOpen(true);
    browser.scrollTo(4350);
    browser.setOpen(false);
    browser.land();
    expect(browser.scrolledTo()).toBe(4350);
  });

  test("closed by Back, also after Back closed a sheet", () => {
    const browser = fakeBrowser();
    browser.setOpen(true);
    browser.layers.push("sheet");
    browser.scrollTo(4350);
    browser.move(-1);
    browser.land();
    expect(browser.scrolledTo()).toBe(4350);
    browser.move(-1);
    expect(browser.isOpen()).toBe(false);
    expect(browser.scrolledTo()).toBe(4350);
  });

  test("and the browser places the page again on later visits", () => {
    const browser = fakeBrowser();
    browser.setOpen(true);
    expect(browser.restoration()).toBe("auto");
    browser.setOpen(false);
    browser.land();
    expect(browser.restoration()).toBe("auto");
  });

  test("also when the viewer is still shrinking into its tile as Back lands", () => {
    const browser = fakeBrowser({ isCloseAnimated: true });
    browser.setOpen(true);
    browser.scrollTo(4350);
    browser.move(-1);
    expect(browser.isOpen()).toBe(true);
    browser.setOpen(false);
    expect(browser.scrolledTo()).toBe(4350);
    expect(browser.at()).toBe(0);
    expect(browser.restoration()).toBe("auto");
  });
});

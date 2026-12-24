// @vitest-environment happy-dom
import { expect, test } from "vite-plus/test";
import { html, render } from "lit-html";
import { steadyEntries } from "./steady-menu";

interface MenuOptions {
  entries: readonly string[];
  isBusy?: boolean;
}

function drawMenu(host: HTMLElement, options: MenuOptions): Element & { open?: boolean } {
  const { entries, isBusy = false } = options;
  render(
    html`<wa-dropdown
      >${steadyEntries(
        entries,
        (entry) => html`<wa-dropdown-item ?disabled=${isBusy}>${entry}</wa-dropdown-item>`,
      )}</wa-dropdown
    >`,
    host,
  );
  const menu = host.querySelector("wa-dropdown");
  if (!menu) throw new Error("no menu");
  return menu;
}

function shown(host: HTMLElement): (string | null)[] {
  return [...host.querySelectorAll("wa-dropdown-item")].map((entry) => entry.textContent);
}

test("a closed menu follows its entries", () => {
  const host = document.createElement("div");
  drawMenu(host, { entries: ["Delete"] });
  drawMenu(host, { entries: ["Copy", "Delete"] });
  expect(shown(host)).toEqual(["Copy", "Delete"]);
});

test("an open menu keeps the entries it opened with, and has the new ones once closed", () => {
  const host = document.createElement("div");
  const menu = drawMenu(host, { entries: ["Archive", "Delete"] });
  menu.open = true;
  drawMenu(host, { entries: ["Copy", "Archive", "Delete"] });
  expect(shown(host)).toEqual(["Archive", "Delete"]);

  // Still closing: a tap can still land on it.
  menu.open = false;
  expect(shown(host)).toEqual(["Archive", "Delete"]);
  menu.dispatchEvent(new Event("wa-after-hide"));
  expect(shown(host)).toEqual(["Copy", "Archive", "Delete"]);
});

test("the entries of an open menu are still drawn anew", () => {
  const host = document.createElement("div");
  const menu = drawMenu(host, { entries: ["Delete"], isBusy: true });
  menu.open = true;
  drawMenu(host, { entries: ["Delete"], isBusy: false });
  expect(host.querySelector("wa-dropdown-item")?.hasAttribute("disabled")).toBe(false);
});

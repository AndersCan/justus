import { expect } from "vite-plus/test";

interface ChooseInViewerMenuOptions {
  value: string;
}

/** Picks an item of the open photo's ⋮ menu, the way the menu reports a pick. */
export function chooseInViewerMenu(scope: ParentNode, options: ChooseInViewerMenuOptions): void {
  const menu = scope.querySelector("wa-dropdown");
  expect(menu).not.toBeNull();
  if (!menu) return;
  menu.dispatchEvent(new CustomEvent("wa-select", { detail: { item: { value: options.value } } }));
}

/** The labels of the ⋮ menu's items, in order; no menu gives []. */
export function viewerMenuItems(scope: ParentNode): (string | undefined)[] {
  return [...scope.querySelectorAll("wa-dropdown-item")].map((entry) => entry.textContent?.trim());
}

import type { AppPage } from "../machines/router-machine";
import { NAV_ORDER, sectionOf } from "./nav-section";
import { canMove, movePages, tabBar } from "./page-transition";

function placeOf(page: AppPage | undefined): number {
  return page?.route === "welcome" ? -1 : NAV_ORDER.findIndex((tab) => tab === sectionOf(page));
}

/** The way the pages move: "left" to a tab further right. Undefined when the tab stays the same. */
function directionOf(
  from: AppPage | undefined,
  to: AppPage | undefined,
): "left" | "right" | undefined {
  const [before, after] = [placeOf(from), placeOf(to)];
  if (before === -1 || after === -1 || before === after) return undefined;
  return after > before ? "left" : "right";
}

/**
 * Runs `apply` (the page swap) as a slide when it changes the bottom tab, and says whether it did.
 * With the side rail, Reduce motion or no view transitions it does nothing.
 */
export function tabSlide(
  from: AppPage | undefined,
  to: AppPage | undefined,
  apply: () => void,
): boolean {
  const direction = directionOf(from, to);
  if (direction === undefined || !canMove() || tabBar() === undefined) return false;
  movePages(direction, { apply });
  return true;
}

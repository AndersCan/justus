import type { AppPage } from "../machines/router-machine";
import { reducedMotion } from "./album-transition";
import { NAV_ORDER, sectionOf } from "./nav-section";

const SLIDE = "data-vt-tab";

/** The slide running now; one it replaced must not clear its direction. */
let running: ViewTransition | undefined;

function tabBar(): HTMLElement | undefined {
  const bar = document.querySelector<HTMLElement>("[data-tab-bar]");
  return bar && getComputedStyle(bar).display !== "none" ? bar : undefined;
}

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

/** While the pages slide, every press lands on the page's root. One on a tab is passed on, so quick taps count. */
function passTabsOn(transition: ViewTransition, bar: HTMLElement): void {
  const root = document.documentElement;
  function press(event: MouseEvent): void {
    if (event.target !== root) return;
    const { top, bottom } = bar.getBoundingClientRect();
    if (event.clientY < top || event.clientY > bottom) return;
    transition.skipTransition();
    const link = document.elementFromPoint(event.clientX, event.clientY)?.closest("a");
    if (link && bar.contains(link)) link.click();
  }
  root.addEventListener("click", press);
  transition.finished.catch(() => {}).finally(() => root.removeEventListener("click", press));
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
  if (direction === undefined || reducedMotion()) return false;
  const bar = tabBar();
  if (bar === undefined || typeof document.startViewTransition !== "function") return false;

  const root = document.documentElement;
  root.setAttribute(SLIDE, direction);
  const transition = document.startViewTransition(apply);
  running = transition;
  passTabsOn(transition, bar);
  transition.ready.catch(() => {});
  transition.finished
    .catch(() => {})
    .finally(() => {
      if (running !== transition) return;
      running = undefined;
      root.removeAttribute(SLIDE);
    });
  return true;
}

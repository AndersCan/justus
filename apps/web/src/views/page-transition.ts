/** What `<html>` says while two pages change places; the styles hang off it. */
const MOVE = "data-vt-page";

export type PageMove = "left" | "right" | "album-open" | "album-close" | "photo-grid";

/** The change running now; one it replaced must not clear what the newer one set. */
let running: ViewTransition | undefined;

export function canMove(): boolean {
  return !reducedMotion() && typeof document.startViewTransition === "function";
}

export function reducedMotion(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
}

/** The bottom bar, when this screen shows one. */
export function tabBar(): HTMLElement | undefined {
  const bar = document.querySelector<HTMLElement>("[data-tab-bar]");
  return bar && getComputedStyle(bar).display !== "none" ? bar : undefined;
}

/** While the pages move, every press lands on the page's root. One on a tab is passed on, so quick taps count. */
function passTabsOn(transition: ViewTransition): void {
  const bar = tabBar();
  if (bar === undefined) return;
  const root = document.documentElement;
  function press(event: MouseEvent): void {
    if (event.target !== root) return;
    const { top, bottom } = bar!.getBoundingClientRect();
    if (event.clientY < top || event.clientY > bottom) return;
    transition.skipTransition();
    const link = document.elementFromPoint(event.clientX, event.clientY)?.closest("a");
    if (link && bar!.contains(link)) link.click();
  }
  root.addEventListener("click", press);
  transition.finished.catch(() => {}).finally(() => root.removeEventListener("click", press));
}

interface PageChange {
  /** Puts the new page on screen. */
  apply: () => void | Promise<void>;
  /** Runs at the end, unless a newer change has taken over. */
  done?: () => void;
}

/** Runs `apply` with the pages moving as `move` says. Call only when `canMove()`. */
export function movePages(move: PageMove, { apply, done }: PageChange): ViewTransition {
  const root = document.documentElement;
  root.setAttribute(MOVE, move);
  const transition = document.startViewTransition(apply);
  running = transition;
  passTabsOn(transition);
  transition.ready.catch(() => {});
  transition.finished
    .catch(() => {})
    .finally(() => {
      if (running !== transition) return;
      running = undefined;
      root.removeAttribute(MOVE);
      done?.();
    });
  return transition;
}

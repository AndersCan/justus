/** Holds the page still behind an open sheet on a phone. With its keyboard open an iPhone scrolls any page that is longer
 * than the screen, also under a sheet and with `overflow: hidden`, and then shows the page between the sheet and the
 * keyboard. A page exactly as high as the screen has nowhere to go, so the page is taken out of the flow and put where it was. */

/** A phone: a finger, and too narrow for a sheet in the middle of the screen. */
const PHONE = "(max-width: 639.9px) and (pointer: coarse)";

interface StillPage {
  shell: HTMLElement;
  /** How far the page was scrolled. */
  scrolled: number;
  /** How much of it was put above the screen. Behind `scrolled` when the page got too short for it. */
  above: number;
  /** Follows a page that gets longer or shorter. */
  sizes: ResizeObserver;
}

const sheets = new Set<object>();
let still: StillPage | undefined;

/** How far the page is scrolled, also while it is held still. */
export function pageScroll(): number {
  return still === undefined ? window.scrollY : aboveScreen();
}

/** How much of the page a hold keeps above the screen; 0 without one. A page that got shorter is still where it was
 * until it is placed again, so what is measured before that adds up. */
export function aboveScreen(): number {
  return still === undefined ? 0 : still.above;
}

/** The farthest the page can be scrolled. */
export function scrollEnd(): number {
  const { scrollHeight, clientHeight } = document.documentElement;
  if (still === undefined) return scrollHeight - window.innerHeight;
  // An iPhone takes its keyboard off `innerHeight`.
  return Math.max(0, still.shell.offsetHeight - clientHeight);
}

/** Moves the page by `px` at once, also while it is held still. */
export function movePage(px: number): void {
  if (still === undefined) {
    window.scrollBy({ top: px, behavior: "instant" });
    return;
  }
  still.scrolled = Math.max(0, aboveScreen() + px);
  place(still);
}

/** Scrolls the page to `top` at once, also while it is held still. */
export function scrollPageTo(top: number): void {
  if (still === undefined) {
    window.scrollTo(0, top);
    return;
  }
  still.scrolled = top;
  place(still);
}

/** Puts the page where it was scrolled to. One that got shorter shows its end. */
function place(page: StillPage): void {
  page.above = Math.min(page.scrolled, scrollEnd());
  const top = -page.above;
  page.shell.style.top = `${top}px`;
}

/** Whether a page is held still that was scrolled down. */
export function isScrolledPageStill(): boolean {
  return still !== undefined && still.scrolled > 0;
}

/** Holds the page still until `letPageMove` is called for every sheet, or `letPageGo`. */
export function keepPageStill(sheet: object): void {
  if (!window.matchMedia(PHONE).matches) return;
  const shell = document.querySelector<HTMLElement>("[data-app-shell]");
  if (shell === null) return;
  sheets.add(sheet);
  if (still !== undefined) return;
  // Below 0 is the iPhone's own bounce.
  const scrolled = Math.max(0, window.scrollY);
  // Asked for by name: with the page only cut short, an iPhone finds out by itself, after its keyboard is on the way.
  window.scrollTo({ top: 0, behavior: "instant" });
  const sizes = new ResizeObserver(() => place(page));
  const page: StillPage = { shell, scrolled, above: scrolled, sizes };
  Object.assign(shell.style, { position: "fixed", left: "0", right: "0" });
  still = page;
  place(page);
  page.sizes.observe(shell);
}

/** The sheet is gone. One that takes its place in the same step finds the page still held. */
export function letPageMove(sheet: object): void {
  if (!sheets.delete(sheet)) return;
  queueMicrotask(() => {
    if (sheets.size === 0) letPageGo();
  });
}

/** Gives the page back its place at once, and scrolls it to where it was held. A sheet closes this way. */
export function letPageGo(): void {
  releasePage(true);
}

/** Gives the page back its place at once for a page change. The page that comes starts at the top of the screen, not
 * at the offset the old page was held at. */
export function letPageGoForNewPage(): void {
  releasePage(false);
}

function releasePage(restoreScroll: boolean): void {
  sheets.clear();
  if (still === undefined) return;
  place(still);
  const { shell, sizes, above: top } = still;
  still = undefined;
  sizes.disconnect();
  Object.assign(shell.style, { position: "", top: "", left: "", right: "" });
  if (restoreScroll) window.scrollTo({ top, behavior: "instant" });
}

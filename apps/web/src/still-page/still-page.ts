/** Holds the page still behind an open sheet on a phone. With its keyboard open an iPhone scrolls any page that is longer
 * than the screen, also under a sheet and with `overflow: hidden`, and then shows the page between the sheet and the
 * keyboard. A page exactly as high as the screen has nowhere to go, so the page is taken out of the flow and put where it was. */

/** A phone: a finger, and too narrow for a sheet in the middle of the screen. */
const PHONE = "(max-width: 639.9px) and (pointer: coarse)";

interface StillPage {
  shell: HTMLElement;
  /** How far the page was scrolled. */
  scrolled: number;
  /** Follows a page that gets longer or shorter. */
  sizes: ResizeObserver;
}

const sheets = new Set<object>();
let still: StillPage | undefined;

/** How far the page is scrolled, also while it is held still. */
export function pageScroll(): number {
  return still === undefined ? window.scrollY : aboveScreen();
}

/** How much of the page a hold keeps above the screen; 0 without one. A page that got shorter shows its end. */
export function aboveScreen(): number {
  return still === undefined ? 0 : Math.min(still.scrolled, scrollEnd());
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

function place(page: StillPage): void {
  const top = -aboveScreen();
  page.shell.style.top = `${top}px`;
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
  const page: StillPage = { shell, scrolled, sizes: new ResizeObserver(() => place(page)) };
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

/** Gives the page back its place at once. Another page is about to come, and the browser notes where this one was. */
export function letPageGo(): void {
  sheets.clear();
  if (still === undefined) return;
  const { shell, sizes } = still;
  const top = aboveScreen();
  still = undefined;
  sizes.disconnect();
  Object.assign(shell.style, { position: "", top: "", left: "", right: "" });
  window.scrollTo({ top, behavior: "instant" });
}

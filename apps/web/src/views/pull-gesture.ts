/**
 * Pulling the page down to refresh it, drawn by the page itself so it is the same on iPhone and
 * Android. The iPhone's web view bounces at the top by itself and Android's does not, so the first
 * move of a pull is taken from the browser on both and the page follows the finger from there.
 */
import { pageScroll } from "../still-page/still-page";

/** The page has moved this far (px) when letting go refreshes: about 125 px of finger on a phone. */
export const REFRESH_AT_PX = 64;

/** How stiff the pull feels; the value iOS uses for its own bounce. */
const STIFFNESS = 0.55;

interface PullLength {
  /** How far the finger has moved down, in px. */
  finger: number;
  /** The height of the screen, in px. */
  screen: number;
}

/** How far the page moves for a finger: close behind it at first, then less and less, as an iPhone list does. */
export function pageMoveFor(length: PullLength): number {
  const { finger, screen } = length;
  if (finger <= 0 || screen <= 0) return 0;
  return (1 - 1 / ((finger * STIFFNESS) / screen + 1)) * screen;
}

export interface PullGesture {
  /** Whether a finger put down on `target` now may pull: the page is one that refreshes, at its top, with nothing over it. */
  mayPull: (target: EventTarget | null) => boolean;
  /** Whether a refresh is running: a pull then moves nothing and asks for nothing. */
  isRefreshing: () => boolean;
  /** The person let go past the point that refreshes. */
  refresh: () => void;
}

interface Finger {
  startX: number;
  startY: number;
  /** How far the page has moved; undefined until the first move says that this is a pull. */
  moved: number | undefined;
  /**
   * Put down while a refresh ran. Its pull is taken from the browser and the page stays where it is: the
   * iPhone's own bounce would add to the hold. That lasts until it lifts, also when the refresh ends first.
   */
  held: boolean;
}

/** At its top and at rest. Below 0 is the iPhone's own bounce, and that touch stays with the browser. */
function isAtTop(): boolean {
  return pageScroll() === 0;
}

/**
 * Follows a finger that pulls `page` down. The page's `data-pull` is `pulling` while it follows the
 * finger and `holding` from a refresh until `release` is called; pull-to-refresh.css draws both.
 *
 * One of the two moves the page in a touch, never both: taking the first move of a pull keeps the web
 * view's own scroll, and so its bounce, from starting; any other touch is left to the browser whole.
 */
export function followPulls(page: HTMLElement, gesture: PullGesture): { release: () => void } {
  let finger: Finger | undefined;
  /** What the fingers now on the page were put down on, and what takes their listeners off again. */
  let touching: { targets: Set<EventTarget>; over: AbortController } | undefined;

  /**
   * The browser waits for `onMove` before it scrolls, so it listens only where a pull can begin. That is
   * settled before the finger comes down: WebKit cannot cancel the first moves for a listener added
   * during the touch (https://bugs.webkit.org/show_bug.cgi?id=185656).
   */
  function listenForPull() {
    if (touching !== undefined) return;
    if (isAtTop()) page.addEventListener("touchmove", onMove, { passive: false });
    else page.removeEventListener("touchmove", onMove);
  }

  function putBack() {
    if (page.dataset.pull === "pulling") delete page.dataset.pull;
  }

  /** The rest of this touch is the browser's. */
  function leaveToBrowser() {
    finger = undefined;
    putBack();
    page.removeEventListener("touchmove", onMove);
  }

  function release() {
    if (!finger?.held) leaveToBrowser();
    delete page.dataset.pull;
    listenForPull();
  }

  function draw(moved: number) {
    page.dataset.pull = "pulling";
    page.style.setProperty("--pull", `${moved}px`);
    page.style.setProperty("--pull-done", String(Math.min(1, moved / REFRESH_AT_PX)));
  }

  /** The end is heard on what was touched: a list drawn again may have taken that off the page by then. */
  function listenForEnd(event: TouchEvent) {
    if (touching === undefined || event.touches.length === 1) {
      touching?.over.abort();
      touching = { targets: new Set(), over: new AbortController() };
    }
    const touched = event.target as HTMLElement;
    touching.targets.add(touched);
    const options = { passive: true, signal: touching.over.signal };
    touched.addEventListener("touchend", onEnd, options);
    touched.addEventListener("touchcancel", onCancel, options);
  }

  function onStart(event: TouchEvent) {
    listenForEnd(event);
    // A second finger is a pinch, never a pull.
    if (event.touches.length !== 1 || !isAtTop() || !gesture.mayPull(event.target)) {
      leaveToBrowser();
      return;
    }
    putBack();
    const [touch] = event.touches;
    finger = {
      startX: touch.clientX,
      startY: touch.clientY,
      moved: undefined,
      held: gesture.isRefreshing(),
    };
  }

  function onMove(event: TouchEvent) {
    if (finger === undefined) return;
    if (event.touches.length !== 1 || !isAtTop()) {
      leaveToBrowser();
      return;
    }
    const [touch] = event.touches;
    const down = touch.clientY - finger.startY;
    const across = Math.abs(touch.clientX - finger.startX);
    if (finger.moved === undefined) {
      if (down === 0 && across === 0) return;
      // Only the first move can be taken from the browser: up, sideways or a scroll already running stays with it.
      if (down <= across || !event.cancelable) {
        leaveToBrowser();
        return;
      }
    }
    if (event.cancelable) event.preventDefault();
    finger.moved = finger.held ? 0 : pageMoveFor({ finger: down, screen: window.innerHeight });
    if (!finger.held) draw(finger.moved);
  }

  /** Listens for the next pull once no finger is on the page; one elsewhere, as on the tab bar, does not count. */
  function fingerUp(event: TouchEvent) {
    finger = undefined;
    if ([...event.touches].some((touch) => touching?.targets.has(touch.target))) return;
    touching?.over.abort();
    touching = undefined;
    listenForPull();
  }

  function onEnd(event: TouchEvent) {
    const moved = finger?.moved ?? 0;
    if (moved >= REFRESH_AT_PX) {
      page.dataset.pull = "holding";
      gesture.refresh();
    } else {
      putBack();
    }
    fingerUp(event);
  }

  function onCancel(event: TouchEvent) {
    leaveToBrowser();
    fingerUp(event);
  }

  page.addEventListener("touchstart", onStart, { passive: true });
  window.addEventListener("scroll", listenForPull, { passive: true });
  listenForPull();
  return { release };
}

import { canMove, movePages } from "../views/page-transition";

/** From `top` to `bottom`, in px from the top of the screen. */
export type ScreenRange = { top: number; bottom: number };

export interface PhotosMove {
  /** Holds the photos before and after; its own element stays. */
  root: HTMLElement;
  /** Photos in this part of the page move; the rest are just there after. */
  range: ScreenRange;
  /** Draws the photos in their new places, and scrolls. Runs once. */
  apply: () => void;
}

export interface SameSpotAsk {
  root: HTMLElement;
  /** The square held before the change; it may have left the page. */
  held: HTMLElement;
}

/** The longest the new places wait for their pictures, in ms: the page stands still for it. */
export const PICTURES_WAIT_MS = 200;

/** At most this many photos and headings move; with more, those nearest the middle of the screen. */
export const MOST_MOVERS = 300;

/** The attributes a square is found by after a change, in the order they are tried. */
type SameSpotAttribute = "data-photo-tile" | "data-day";

interface SameSpotFindOptions {
  root: HTMLElement;
  attribute: SameSpotAttribute;
  attributeKey: string;
}

/** A moving element and the view-transition-name it was given. */
interface MovePhotosMover {
  element: HTMLElement;
  name: string;
}

interface MovePhotosRangeAsk {
  root: HTMLElement;
  range: ScreenRange;
}

interface MovePhotosArrivalsAsk {
  root: HTMLElement;
  movers: readonly MovePhotosMover[];
}

const movePhotosNameProperty = "view-transition-name";

/** True between the start and the end of a move. */
let arePhotosMovingNow = false;

/** True while photos move; a new step waits for it. */
export function arePhotosMoving(): boolean {
  return arePhotosMovingNow;
}

/** Where the held square is now: itself, else the same photo or day in `root`. */
export function sameSpot(ask: SameSpotAsk): HTMLElement | undefined {
  const { root, held } = ask;
  if (root.contains(held)) return held;
  const attributes: SameSpotAttribute[] = ["data-photo-tile", "data-day"];
  for (const attribute of attributes) {
    const heldKey = held.getAttribute(attribute);
    const hasKey = heldKey !== null && heldKey !== "";
    if (!hasKey) continue;
    const found = sameSpotFind({ root, attribute, attributeKey: heldKey });
    if (found !== undefined) return found;
  }
  return undefined;
}

/** The first element in `root`, in page order, whose attribute holds `attributeKey`. */
function sameSpotFind(options: SameSpotFindOptions): HTMLElement | undefined {
  const { root, attribute, attributeKey } = options;
  for (const element of root.querySelectorAll<HTMLElement>(`[${attribute}]`)) {
    if (element.getAttribute(attribute) === attributeKey) return element;
  }
  return undefined;
}

/** Runs `apply` with the photos and headings moving from their old places to their new ones. */
export function movePhotos(move: PhotosMove): void {
  if (!canMove()) {
    move.apply();
    return;
  }
  const { root } = move;
  const movers = movePhotosNameMovers({ root, range: move.range });
  const arrivals: HTMLElement[] = [];
  arePhotosMovingNow = true;
  window.addEventListener("wheel", movePhotosCtrlWheel, { passive: false });
  window.addEventListener("gesturestart", movePhotosNoZoom, { passive: false });
  window.addEventListener("gesturechange", movePhotosNoZoom, { passive: false });

  function end(): void {
    for (const element of [...movers.map((mover) => mover.element), ...arrivals]) {
      element.style.removeProperty(movePhotosNameProperty);
    }
    window.removeEventListener("wheel", movePhotosCtrlWheel);
    window.removeEventListener("gesturestart", movePhotosNoZoom);
    window.removeEventListener("gesturechange", movePhotosNoZoom);
    arePhotosMovingNow = false;
  }

  const transition = movePages("photo-grid", {
    apply: () => {
      move.apply();
      arrivals.push(...movePhotosNameArrivals({ root, movers }));
      return movePhotosWaitForPictures(root);
    },
  });
  transition.finished.then(end, end);
}

/** Gives the photos and headings in reach of `range` a name each, at most {@link MOST_MOVERS}. */
function movePhotosNameMovers(ask: MovePhotosRangeAsk): MovePhotosMover[] {
  const { root, range } = ask;
  const middle = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
  const near: { element: HTMLElement; gap: number }[] = [];
  for (const element of root.querySelectorAll<HTMLElement>("[data-motion-key]")) {
    const rect = element.getBoundingClientRect();
    if (rect.top >= range.bottom || rect.bottom <= range.top) continue;
    near.push({ element, gap: Math.hypot(rect.left - middle.x, rect.top - middle.y) });
  }
  const isCrowded = near.length > MOST_MOVERS;
  const moving = isCrowded ? near.sort((a, b) => a.gap - b.gap).slice(0, MOST_MOVERS) : near;
  return moving.map(({ element }, index) => {
    const name = `grid-${index}`;
    element.style.setProperty(movePhotosNameProperty, name);
    return { element, name };
  });
}

/** The new element for each mover whose old one left the page: it takes the old name. */
function movePhotosNameArrivals(ask: MovePhotosArrivalsAsk): HTMLElement[] {
  const { root, movers } = ask;
  const names = new Map<string, string>();
  for (const { element, name } of movers) {
    if (!root.contains(element)) names.set(element.dataset.motionKey ?? "", name);
  }
  const arrivals: HTMLElement[] = [];
  if (names.size === 0) return arrivals;
  for (const element of root.querySelectorAll<HTMLElement>("[data-motion-key]")) {
    const key = element.dataset.motionKey ?? "";
    const name = names.get(key);
    if (name === undefined) continue;
    names.delete(key);
    element.style.setProperty(movePhotosNameProperty, name);
    arrivals.push(element);
  }
  return arrivals;
}

/** Waits, at most {@link PICTURES_WAIT_MS}, for the pictures on screen that have not loaded. */
function movePhotosWaitForPictures(root: HTMLElement): Promise<void> | undefined {
  const pending: Promise<void>[] = [];
  for (const picture of root.querySelectorAll<HTMLImageElement>("img")) {
    if (picture.complete || !movePhotosIsOnScreen(picture)) continue;
    picture.loading = "eager";
    pending.push(picture.decode().then(movePhotosIgnoreResult, movePhotosIgnoreResult));
  }
  if (pending.length === 0) return undefined;
  return movePhotosWaitAtMost(Promise.all(pending).then(movePhotosIgnoreResult));
}

function movePhotosIsOnScreen(element: HTMLElement): boolean {
  const rect = element.getBoundingClientRect();
  return rect.bottom > 0 && rect.top < window.innerHeight;
}

/** A picture that failed to decode is not waited for; neither is one that decodes. */
function movePhotosIgnoreResult(): void {}

/** Settles with `wait`, or after {@link PICTURES_WAIT_MS} when that comes first. */
function movePhotosWaitAtMost(wait: Promise<void>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, PICTURES_WAIT_MS);
  });
  return Promise.race([wait, timeout]).finally(() => clearTimeout(timer));
}

/** A pinch on the trackpad arrives as a wheel with ctrlKey; it must not zoom the page. */
function movePhotosCtrlWheel(event: WheelEvent): void {
  if (event.ctrlKey) event.preventDefault();
}

/** Browser gesture zoom, which the photos take over while they move. */
function movePhotosNoZoom(event: Event): void {
  event.preventDefault();
}

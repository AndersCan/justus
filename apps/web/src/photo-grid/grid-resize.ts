import { prefs, prefsActor } from "../machines/prefs-machine";
import { type Density, densityAfter, type GridStep } from "../utils/gallery-density";
import type { GridStepAsk, ScreenPoint } from "./grid-pinch";
import { canMove, movePages } from "../views/page-transition";

/** A photo's box on screen. */
export type TileRect = { top: number; left: number; width: number; height: number };

/** A photo's box on screen before and after the grid changed. */
export interface HeldTile {
  before: TileRect;
  after: TileRect;
  at: ScreenPoint;
}

export interface MovingRangeAsk {
  step: GridStep;
  at: ScreenPoint;
  screenHeight: number;
}

/** From `top` to `bottom`, in px from the top of the screen. */
export type ScreenRange = { top: number; bottom: number };

/** One step to smaller photos shows at most this many times as many: 5 in a row after 3, squared, rounded up. */
const MOST_GROWTH = 3;

/** True while a step's transition runs. */
let stepGridMoving = false;

/** The tile to hold still: the one `at` is on, else the nearest one. */
export function tileAt(tiles: readonly TileRect[], at: ScreenPoint): number | undefined {
  let nearest: number | undefined;
  let nearestGap = Infinity;
  for (let index = 0; index < tiles.length; index++) {
    if (tileAtOn(tiles[index], at)) return index;
    const gap = tileAtGap(tiles[index], at);
    if (gap < nearestGap) {
      nearest = index;
      nearestGap = gap;
    }
  }
  return nearest;
}

/** Whether `at` is on the box: its left and top edges count, its right and bottom ones do not. */
function tileAtOn(tile: TileRect, at: ScreenPoint): boolean {
  const insideX = at.x >= tile.left && at.x < tile.left + tile.width;
  const insideY = at.y >= tile.top && at.y < tile.top + tile.height;
  return insideX && insideY;
}

/** Straight-line distance from `at` to the box; 0 when `at` is on it. */
function tileAtGap(tile: TileRect, at: ScreenPoint): number {
  const beyondX = Math.max(tile.left - at.x, at.x - (tile.left + tile.width), 0);
  const beyondY = Math.max(tile.top - at.y, at.y - (tile.top + tile.height), 0);
  return Math.hypot(beyondX, beyondY);
}

/** How far to scroll down so that the spot of the photo at `at` is on screen where it was. */
export function scrollToHold(hold: HeldTile): number {
  const { before, after, at } = hold;
  const share =
    before.height === 0 ? 0 : Math.min(1, Math.max(0, (at.y - before.top) / before.height));
  const spotBefore = before.top + share * before.height;
  return after.top + share * after.height - spotBefore;
}

/** The part of the page whose photos can be on screen before or after the step. */
export function movingRange(ask: MovingRangeAsk): ScreenRange {
  const { step, at, screenHeight } = ask;
  if (step === "bigger") return { top: 0, bottom: screenHeight };
  return {
    top: at.y - at.y * MOST_GROWTH,
    bottom: at.y + (screenHeight - at.y) * MOST_GROWTH,
  };
}

/**
 * Changes the size of the photos by one step; each moves to its new place, and the one at `at` stays there.
 * False while the last step still moves.
 */
export function stepGrid(ask: GridStepAsk): boolean {
  if (stepGridMoving) return false;
  const next = densityAfter(prefsActor.snapshot().context.density, ask.step);
  if (next === undefined) return true;

  const tiles = [...ask.grid.querySelectorAll<HTMLElement>("[data-photo-tile]")];
  const rects: DOMRect[] = [];
  for (const tile of tiles) rects.push(tile.getBoundingClientRect());
  const heldIndex = tileAt(rects, ask.at);
  const held =
    heldIndex === undefined ? undefined : { element: tiles[heldIndex], before: rects[heldIndex] };

  function change(density: Density): void {
    prefs.setDensity(density);
    if (held === undefined) return;
    const stillOnPage = held.element.isConnected;
    if (!stillOnPage) return;
    const after = held.element.getBoundingClientRect();
    window.scrollBy(0, scrollToHold({ before: held.before, after, at: ask.at }));
  }

  if (!canMove()) {
    change(next);
    return true;
  }

  const range = movingRange({ step: ask.step, at: ask.at, screenHeight: window.innerHeight });
  const movers: HTMLElement[] = [];
  for (const element of ask.grid.querySelectorAll<HTMLElement>("[data-motion-key]")) {
    const rect = element.getBoundingClientRect();
    const overlaps = rect.top < range.bottom && rect.bottom > range.top;
    if (overlaps) movers.push(element);
  }
  for (let moverIndex = 0; moverIndex < movers.length; moverIndex++) {
    movers[moverIndex].style.setProperty("view-transition-name", `grid-${moverIndex}`);
  }

  function end(): void {
    window.removeEventListener("wheel", stepGridPinchWheel);
    window.removeEventListener("gesturestart", stepGridNoZoom);
    window.removeEventListener("gesturechange", stepGridNoZoom);
    for (const mover of movers) mover.style.removeProperty("view-transition-name");
    stepGridMoving = false;
  }

  // Until it is over they land on the page's root, not on the grid, and would zoom the page.
  window.addEventListener("wheel", stepGridPinchWheel, { passive: false });
  window.addEventListener("gesturestart", stepGridNoZoom, { passive: false });
  window.addEventListener("gesturechange", stepGridNoZoom, { passive: false });
  stepGridMoving = true;
  const transition = movePages("photo-grid", { apply: () => change(next) });
  transition.finished.then(end, end);
  return true;
}

/** A pinch on the trackpad arrives as a wheel with ctrlKey; it must not zoom the page. */
function stepGridPinchWheel(event: WheelEvent): void {
  if (event.ctrlKey) event.preventDefault();
}

/** Browser gesture zoom, which the grid takes over while photos move. */
function stepGridNoZoom(event: Event): void {
  event.preventDefault();
}

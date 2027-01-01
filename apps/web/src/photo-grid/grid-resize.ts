import { prefs, prefsActor } from "../machines/prefs-machine";
import { type GridStep, type PhotoZoom, zoomAfter } from "../utils/gallery-density";
import type { GridStepAsk, ScreenPoint } from "./grid-pinch";
import { arePhotosMoving, movePhotos, sameSpot, type ScreenRange } from "./move-photos";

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

/** One step to smaller photos shows at most this many times as many: 5 in a row after 3, squared, rounded up. */
const MOST_GROWTH = 3;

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

export interface ZoomChange {
  grid: HTMLElement;
  next: PhotoZoom;
  /** Whether that makes the photos bigger or smaller. */
  step: GridStep;
  /** The photo here stays here. Undefined: the page does not scroll. */
  at: ScreenPoint | undefined;
  /** Called once the photos are drawn in their new places. */
  onDrawn?: () => void;
}

/** Shows the photos at another size, or as a calendar; each moves to its new place. Not while others still move. */
export function changeZoom(change: ZoomChange): void {
  const { grid, next, step, at, onDrawn } = change;
  const { isCalendar } = prefsActor.snapshot().context;
  const held = at === undefined ? undefined : changeZoomHeld(grid, at);

  function apply(): void {
    // The calendar goes by date taken, and so do the photos it opens on.
    if (isCalendar) prefs.showSortForNow("taken");
    prefs.setZoom(next);
    onDrawn?.();
    if (held === undefined || at === undefined) return;
    const now = sameSpot({ root: grid, held: held.element });
    if (now === undefined) return;
    const after = now.getBoundingClientRect();
    window.scrollBy(0, scrollToHold({ before: held.before, after, at }));
  }

  const spot = at ?? { x: 0, y: 0 };
  const range = movingRange({ step, at: spot, screenHeight: window.innerHeight });
  movePhotos({ root: grid, range, apply });
}

/** The tile at the spot, with its box as it is now. */
function changeZoomHeld(grid: HTMLElement, at: ScreenPoint) {
  const tiles = [...grid.querySelectorAll<HTMLElement>("[data-photo-tile]")];
  const rects = tiles.map((tile) => tile.getBoundingClientRect());
  const index = tileAt(rects, at);
  return index === undefined ? undefined : { element: tiles[index], before: rects[index] };
}

/**
 * Changes the size of the photos by one step; past the smallest they become a calendar. The one at `at` stays there.
 * False while the last step still moves.
 */
export function stepGrid(ask: GridStepAsk): boolean {
  if (arePhotosMoving()) return false;
  const { density, isCalendar } = prefsActor.snapshot().context;
  const next = zoomAfter(isCalendar ? "month" : density, ask.step);
  if (next !== undefined) changeZoom({ grid: ask.grid, next, at: ask.at, step: ask.step });
  return true;
}

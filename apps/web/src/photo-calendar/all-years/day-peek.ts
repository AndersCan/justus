import { html, nothing, render, type TemplateResult } from "lit-html";
import { styleMap } from "lit-html/directives/style-map.js";
import type { AlbumCover } from "../../cover-photo/cover-photo";
import type { ScreenPoint } from "../../photo-grid/grid-pinch";
import { tileAt, type TileRect } from "../../photo-grid/grid-resize";
import type { DayKey } from "../photo-days";

/** What the card over a day says. */
export interface PeekedDay {
  cover: AlbumCover | undefined;
  /** "12 August 2026". */
  date: string;
  /** "24 photos", or "24 photos, Crete" in an event with a name. */
  items: string;
}

export interface DayPeekOptions {
  dayOf: (day: DayKey) => PeekedDay | undefined;
  /** The finger let go on a day; `tile` is its element. */
  openDay: (day: DayKey, tile: HTMLElement) => void;
  /** Aborted when the days leave the page. */
  signal: AbortSignal;
}

/** A touch this far sideways, in px, peeks; one that goes up or down scrolls. */
export const PEEK_START_PX = 8;
/** The finger finds a day at most this far away, in px; */
export const FINGER_REACH_PX = 60;
/** the mouse only this far. */
export const MOUSE_REACH_PX = 4;

/** The card's size, and its least distance to the edges of the screen and to the finger, in px. */
export const CARD = { width: 150, height: 156, edge: 6, gap: 44 };

export interface CardPlaceAsk {
  /** Where the finger is on screen. */
  at: { x: number; y: number };
  screenWidth: number;
}

export interface CardPlace {
  left: number;
  top: number;
}

/** The finger's touch, and whether it has started to peek. */
interface PeekTouch {
  id: number;
  startX: number;
  startY: number;
  peeking: boolean;
}

/** The day a card shows, and its tile. */
interface PeekSpot {
  day: DayKey;
  tile: HTMLElement;
}

/** Where the pointer is, and how far from a day it may be. */
interface PeekLook {
  at: ScreenPoint;
  reach: number;
}

/** Where the card goes on screen: over the finger, else under it where the screen ends; never past a side. */
export function cardPlace(ask: CardPlaceAsk): CardPlace {
  const centered = ask.at.x - CARD.width / 2;
  const rightmost = ask.screenWidth - CARD.width - CARD.edge;
  const left = Math.max(CARD.edge, Math.min(centered, rightmost));
  const above = ask.at.y - CARD.gap - CARD.height;
  const top = above < CARD.edge ? ask.at.y + CARD.gap : above;
  return { left, top };
}

/** The photo of a day, its date and what it holds. */
export function dayCard(day: PeekedDay, options: CardPlace): TemplateResult {
  const place = styleMap({
    left: `${options.left}px`,
    top: `${options.top}px`,
    width: `${CARD.width}px`,
  });
  const cover = dayCardCover(day.cover);
  return html`<div
    class="pointer-events-none fixed z-40 overflow-hidden rounded-xl bg-surface shadow-lg ring-1 ring-line"
    aria-hidden="true"
    data-day-card
    style=${place}
  >
    ${cover}
    <div class="block truncate px-2 pt-1 text-xs font-semibold text-fg">${day.date}</div>
    <div class="block truncate px-2 pb-1 text-xs text-muted">${day.items}</div>
  </div>`;
}

/** The cover's picture, or an empty box of the same look when there is none. */
function dayCardCover(cover: AlbumCover | undefined): TemplateResult {
  if (cover === undefined) return html`<div class="h-28 w-full bg-subtle"></div>`;
  return html`<img
    class="h-28 w-full object-cover bg-subtle"
    src=${cover.pictureUrl}
    alt=""
    referrerpolicy="no-referrer"
  />`;
}

/** Straight-line distance from the point to the box, in px; 0 when the point is on it. */
function dayPeekGap(box: TileRect, point: ScreenPoint): number {
  const beyondX = Math.max(box.left - point.x, point.x - (box.left + box.width), 0);
  const beyondY = Math.max(box.top - point.y, point.y - (box.top + box.height), 0);
  return Math.hypot(beyondX, beyondY);
}

/**
 * Shows the card of the day under a finger that slides sideways over a year, or under the mouse. The finger opens the
 * day it lets go on; one that goes up or down scrolls the page.
 */
export function followPeeks(root: HTMLElement, options: DayPeekOptions): void {
  const { signal } = options;
  /** The finger that may peek; undefined once it scrolls, lets go or is joined by a second. */
  let touch: PeekTouch | undefined;
  /** The day the card shows, and its tile. */
  let shown: PeekSpot | undefined;
  /** The `<div>` the card is drawn into, made with the first card. */
  let host: HTMLDivElement | undefined;
  /** The year strip of the last move that found one. */
  let lastStrip: HTMLElement | undefined;

  function followPeeksStripAt(point: ScreenPoint): HTMLElement | undefined {
    const under = document.elementFromPoint(point.x, point.y);
    const strip = under?.closest("[data-year-strip]");
    if (strip instanceof HTMLElement) lastStrip = strip;
    return lastStrip;
  }

  function followPeeksSpotAt(look: PeekLook): PeekSpot | undefined {
    const strip = followPeeksStripAt(look.at);
    if (strip === undefined) return undefined;
    const tiles = Array.from(strip.querySelectorAll<HTMLElement>("[data-day]"));
    const boxes = tiles.map((tile) => tile.getBoundingClientRect());
    const index = tileAt(boxes, look.at);
    if (index === undefined) return undefined;
    const tile = tiles[index];
    const box = boxes[index];
    if (tile === undefined || box === undefined) return undefined;
    if (dayPeekGap(box, look.at) > look.reach) return undefined;
    return { day: tile.dataset.day ?? "", tile };
  }

  function followPeeksHost(): HTMLDivElement {
    if (host === undefined) {
      host = document.createElement("div");
      document.body.append(host);
    }
    return host;
  }

  function followPeeksHide(): void {
    shown = undefined;
    if (host !== undefined) render(nothing, host);
  }

  function followPeeksLook(look: PeekLook): void {
    const spot = followPeeksSpotAt(look);
    const peeked = spot === undefined ? undefined : options.dayOf(spot.day);
    if (spot === undefined || peeked === undefined) {
      followPeeksHide();
      return;
    }
    shown = spot;
    const place = cardPlace({ at: look.at, screenWidth: window.innerWidth });
    render(dayCard(peeked, place), followPeeksHost());
  }

  function followPeeksCancel(): void {
    touch = undefined;
    followPeeksHide();
  }

  function followPeeksDown(event: PointerEvent): void {
    if (event.pointerType === "mouse") return;
    if (touch !== undefined) {
      if (touch.id !== event.pointerId) followPeeksCancel();
      return;
    }
    if (!event.isPrimary) return;
    touch = {
      id: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      peeking: false,
    };
  }

  function followPeeksMove(event: PointerEvent): void {
    const point = { x: event.clientX, y: event.clientY };
    if (event.pointerType === "mouse") {
      if (event.buttons === 0) followPeeksLook({ at: point, reach: MOUSE_REACH_PX });
      return;
    }
    if (touch === undefined || touch.id !== event.pointerId) return;
    const across = point.x - touch.startX;
    const along = point.y - touch.startY;
    if (!touch.peeking) {
      if (Math.hypot(across, along) <= PEEK_START_PX) return;
      if (Math.abs(across) <= Math.abs(along)) {
        touch = undefined;
        return;
      }
      touch.peeking = true;
      if (typeof root.setPointerCapture === "function") root.setPointerCapture(event.pointerId);
    }
    followPeeksLook({ at: point, reach: FINGER_REACH_PX });
  }

  function followPeeksUp(event: PointerEvent): void {
    if (touch === undefined || touch.id !== event.pointerId) return;
    const peeking = touch.peeking;
    touch = undefined;
    if (!peeking) return;
    const spot = shown;
    followPeeksHide();
    if (spot === undefined) return;
    root.addEventListener("click", followPeeksClick, { capture: true, once: true, signal });
    // A slide may end without a click: then the next one counts.
    setTimeout(followPeeksClicksCount, 0);
    options.openDay(spot.day, spot.tile);
  }

  function followPeeksClick(event: MouseEvent): void {
    event.preventDefault();
    event.stopPropagation();
  }

  function followPeeksClicksCount(): void {
    root.removeEventListener("click", followPeeksClick, { capture: true });
  }

  function followPeeksLeave(event: PointerEvent): void {
    if (event.pointerType === "mouse") followPeeksHide();
  }

  function followPeeksEnd(): void {
    touch = undefined;
    followPeeksHide();
    host?.remove();
    host = undefined;
  }

  root.addEventListener("pointerdown", followPeeksDown, { signal });
  root.addEventListener("pointermove", followPeeksMove, { signal });
  root.addEventListener("pointerup", followPeeksUp, { signal });
  root.addEventListener("pointercancel", followPeeksCancel, { signal });
  root.addEventListener("pointerleave", followPeeksLeave, { signal });
  window.addEventListener("scroll", followPeeksHide, { passive: true, signal });
  signal.addEventListener("abort", followPeeksEnd, { once: true });
}

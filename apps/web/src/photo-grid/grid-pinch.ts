import { noChange } from "lit-html";
import { AsyncDirective } from "lit-html/async-directive.js";
import { directive, type ElementPart, type PartInfo, PartType } from "lit-html/directive.js";
import type { GridStep } from "../utils/gallery-density";
import { isPageZoomed } from "../utils/page-zoom";

/** A place on screen, in px from its top left corner. */
export type ScreenPoint = { x: number; y: number };

export interface GridStepAsk {
  grid: HTMLElement;
  step: GridStep;
  /** Between the two fingers, or under the mouse: the photo here stays here. */
  at: ScreenPoint;
}

/** Takes one step. False when it could not yet, as the last step still moves: the same ask comes again later. */
export type StepGrid = (ask: GridStepAsk) => boolean;

export interface PinchOptions {
  stepGrid: StepGrid;
  /** Aborted when the grid leaves the page. */
  signal: AbortSignal;
}

/** How far the fingers must spread, as a factor, for one step; closing by the same factor is one the other way. */
export const PINCH_STEP = 1.3;

/** How much ctrl+scroll makes one step, in px. One notch of a mouse wheel is more, whatever the browser. */
export const WHEEL_STEP_PX = 40;

/** Ctrl+scroll that rests this long starts counting from 0 again. */
export const WHEEL_REST_MS = 200;

/** The step a spread asks for: the distance now divided by the distance at the last step. */
export function stepOfSpread(spread: number): GridStep | undefined {
  if (!Number.isFinite(spread) || spread === 0) return undefined;
  if (spread >= PINCH_STEP) return "bigger";
  if (spread <= 1 / PINCH_STEP) return "smaller";
  return undefined;
}

/** One wheel event's vertical scroll in px; Firefox counts a mouse wheel in lines. */
export function wheelPx(event: Pick<WheelEvent, "deltaY" | "deltaMode">): number {
  if (event.deltaMode === 1) return event.deltaY * 16;
  if (event.deltaMode === 2) return event.deltaY * window.innerHeight;
  return event.deltaY;
}

/**
 * Calls `stepGrid` for each step two fingers, a trackpad pinch or ctrl+scroll make on `grid`. A refused step
 * is asked again at the next move. In a page that is zoomed in, all stay the browser's: the way back out.
 */
export function followPinches(grid: HTMLElement, pinch: PinchOptions): void {
  const { signal } = pinch;
  /** The distance between the two fingers at the last step; undefined while no touch pinch runs. */
  let touchBase: number | undefined;
  /** What the fingers went down on. Their moves are heard there, as a step may take a touched tile off the page. */
  const touched = new Set<HTMLElement>();
  /** An iPhone sends gesture events for the same fingers; they count only for a trackpad. */
  let isTouched = false;
  /** The scale at the last step of a trackpad pinch. */
  let gestureBase = 1;
  /** The ctrl+scroll sum in px, and the timeStamp of the last event counted into it. */
  let wheelSum = 0;
  let wheelAt: number | undefined;

  function followPinchesZoomed(): boolean {
    return isPageZoomed(window.visualViewport ?? undefined);
  }

  function followPinchesDistance(a: Touch, b: Touch): number {
    return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  }

  /** Safari's gesture events carry these; a plain Event does not, and is ignored. */
  function followPinchesIsGesture(
    event: Event,
  ): event is Event & { scale: number; clientX: number; clientY: number } {
    return (
      "scale" in event &&
      typeof event.scale === "number" &&
      "clientX" in event &&
      typeof event.clientX === "number" &&
      "clientY" in event &&
      typeof event.clientY === "number"
    );
  }

  function followPinchesEndPinch() {
    touchBase = undefined;
    for (const element of touched) element.removeEventListener("touchmove", followPinchesTouchMove);
    touched.clear();
  }

  /** Heard on the touched tile, as a grid drawn again may have taken it off the page. */
  function followPinchesTouchEnd(event: TouchEvent) {
    isTouched = event.touches.length > 0;
    if (followPinchesZoomed()) return;
    if (event.touches.length < 2) followPinchesEndPinch();
  }

  function followPinchesTouchStart(event: TouchEvent) {
    const { target } = event;
    if (!(target instanceof Element)) return;
    isTouched = true;
    const endOptions = { passive: true, signal };
    const tile = target.closest<HTMLElement>("[data-photo-tile]") ?? grid;
    tile.addEventListener("touchend", followPinchesTouchEnd, endOptions);
    tile.addEventListener("touchcancel", followPinchesTouchEnd, endOptions);
    if (followPinchesZoomed()) return;
    const { touches } = event;
    if (touches.length === 1) touched.clear();
    touched.add(tile);
    if (touches.length === 2) {
      if (event.cancelable) event.preventDefault();
      touchBase = followPinchesDistance(touches[0], touches[1]);
      const moveOptions = { passive: false, signal };
      for (const element of touched) {
        element.addEventListener("touchmove", followPinchesTouchMove, moveOptions);
      }
    } else if (touches.length > 2) {
      followPinchesEndPinch();
    }
  }

  function followPinchesTouchMove(event: TouchEvent) {
    if (followPinchesZoomed() || touchBase === undefined) return;
    const { touches } = event;
    if (touches.length !== 2) return;
    if (event.cancelable) event.preventDefault();
    const [a, b] = touches;
    const distance = followPinchesDistance(a, b);
    const step = stepOfSpread(distance / touchBase);
    if (step === undefined) return;
    const at = { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 };
    if (pinch.stepGrid({ grid, step, at })) touchBase = distance;
  }

  function followPinchesWheel(event: WheelEvent) {
    if (!event.ctrlKey || followPinchesZoomed()) return;
    event.preventDefault();
    const px = wheelPx(event);
    const rested = wheelAt !== undefined && event.timeStamp - wheelAt > WHEEL_REST_MS;
    const turned = (px < 0 && wheelSum > 0) || (px > 0 && wheelSum < 0);
    if (rested || turned) wheelSum = 0;
    wheelAt = event.timeStamp;
    wheelSum += px;
    if (Math.abs(wheelSum) < WHEEL_STEP_PX) return;
    const step: GridStep = wheelSum < 0 ? "bigger" : "smaller";
    if (pinch.stepGrid({ grid, step, at: { x: event.clientX, y: event.clientY } })) wheelSum = 0;
  }

  function followPinchesGestureStart(event: Event) {
    if (followPinchesZoomed() || !followPinchesIsGesture(event)) return;
    event.preventDefault();
    gestureBase = 1;
  }

  function followPinchesGestureChange(event: Event) {
    if (followPinchesZoomed() || !followPinchesIsGesture(event)) return;
    event.preventDefault();
    if (isTouched) return;
    const step = stepOfSpread(event.scale / gestureBase);
    if (step === undefined) return;
    if (pinch.stepGrid({ grid, step, at: { x: event.clientX, y: event.clientY } })) {
      gestureBase = event.scale;
    }
  }

  // `touchmove` is heard only while two fingers are down, so one finger scrolls without waiting for this code.
  grid.addEventListener("touchstart", followPinchesTouchStart, { passive: false, signal });
  grid.addEventListener("wheel", followPinchesWheel, { passive: false, signal });
  grid.addEventListener("gesturestart", followPinchesGestureStart, { passive: false, signal });
  grid.addEventListener("gesturechange", followPinchesGestureChange, { passive: false, signal });
}

class GridPinch extends AsyncDirective {
  #grid: HTMLElement | undefined;
  #stepGrid: StepGrid | undefined;
  #over: AbortController | undefined;

  constructor(info: PartInfo) {
    super(info);
    if (info.type !== PartType.ELEMENT) throw new Error("gridPinch goes on an element");
  }

  render(_stepGrid: StepGrid) {
    return noChange;
  }

  override update(part: ElementPart, [stepGrid]: [StepGrid]) {
    if (!(part.element instanceof HTMLElement)) return noChange;
    this.#grid = part.element;
    this.#stepGrid = stepGrid;
    if (this.isConnected) this.#listen();
    return noChange;
  }

  #listen() {
    const isListening = this.#over !== undefined;
    if (isListening) return;
    if (!this.#grid || !this.#stepGrid) return;
    this.#over = new AbortController();
    followPinches(this.#grid, { stepGrid: this.#stepGrid, signal: this.#over.signal });
  }

  protected override disconnected() {
    this.#over?.abort();
    this.#over = undefined;
  }

  protected override reconnected() {
    this.#listen();
  }
}

/** Two fingers, a trackpad pinch or ctrl+scroll on the element change the size of its photos. */
export const gridPinch = directive(GridPinch);

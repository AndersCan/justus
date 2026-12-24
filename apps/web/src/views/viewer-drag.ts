import {
  type DragKind,
  dragKind,
  goesOn,
  type Move,
  resisted,
  type Sample,
  speedOf,
} from "../utils/swipe";

/** One finger on the open photo or video: the picture follows it, and letting go steps, closes or springs back. */

/** Which neighbour: the one before (-1) or the one after (1). */
export type StepDirection = 1 | -1;

export interface ViewerDragOptions {
  /** The layer that holds the picture and its neighbours. */
  stage: () => HTMLElement | undefined;
  hasNeighbour: (direction: StepDirection) => boolean;
  step: (direction: StepDirection) => void;
  close: () => void;
  /** Whether a touch is not for the viewer: the page is zoomed, or it is on the video's own controls. */
  isLeftAlone: (touchEvent: TouchEvent) => boolean;
  now: () => number;
}

interface Drag {
  kind: DragKind | undefined;
  samples: Sample[];
}

/** The part of the width the picture moves before it goes on without a flick. */
const STEP_PART = 1 / 3;
/** The same for the height, to close. */
const CLOSE_PART = 1 / 7;
/** Browsers send the click of a touch within this time after it ends. */
const LATE_CLICK_MS = 350;

const STILL: Move = { x: 0, y: 0 };

export interface ViewerDrag {
  touchStarted: (touchEvent: TouchEvent) => void;
  touchMoved: (touchEvent: TouchEvent) => void;
  touchEnded: (touchEvent: TouchEvent) => void;
  touchCancelled: () => void;
  /** Whether a click now belongs to a drag or a pinch that just ended. */
  isLateClick: () => boolean;
}

export function viewerDrag(options: ViewerDragOptions): ViewerDrag {
  const { stage, hasNeighbour, step, close, isLeftAlone, now } = options;
  let drag: Drag | undefined;
  // Fingers still down after a second one joined belong to a pinch, never to a drag.
  let isPinch = false;
  let clicksCountFrom = 0;

  function springBack(): void {
    drag = undefined;
    settle(stage(), undefined);
  }

  function touchStarted(touchEvent: TouchEvent): void {
    // A new touch: the click it ends in is its own.
    clicksCountFrom = 0;
    if (touchEvent.touches.length > 1) {
      isPinch = true;
      springBack();
      return;
    }
    const isIgnored = isPinch || isLeftAlone(touchEvent);
    drag = isIgnored ? undefined : { kind: undefined, samples: [sampleOf(touchEvent.touches[0])] };
  }

  function sampleOf(touch: Touch): Sample {
    return { x: touch.clientX, y: touch.clientY, at: now() };
  }

  /** Takes the finger's new place and says how far it is from where it started. */
  function follow(running: Drag, touch: Touch): Move {
    const [first] = running.samples;
    const sample = sampleOf(touch);
    running.samples.push(sample);
    const move = { x: sample.x - first.x, y: sample.y - first.y };
    running.kind ??= dragKind(move);
    return move;
  }

  function touchMoved(touchEvent: TouchEvent): void {
    if (drag === undefined) return;
    if (isLeftAlone(touchEvent)) {
      springBack();
      return;
    }
    const move = follow(drag, touchEvent.touches[0]);
    if (drag.kind === undefined || drag.kind === "none") return;
    // The browser then sends no click for this touch, and a video under the finger takes no part.
    if (touchEvent.cancelable) touchEvent.preventDefault();
    place(stage(), offsetOf(drag.kind, move));
  }

  function offsetOf(kind: DragKind, move: Move): Move {
    if (kind === "down") {
      return { x: 0, y: Math.max(0, move.y) };
    }
    const direction = move.x < 0 ? 1 : -1;
    const width = stage()?.clientWidth ?? 0;
    return { x: hasNeighbour(direction) ? move.x : resisted(move.x, width), y: 0 };
  }

  function touchEnded(touchEvent: TouchEvent): void {
    const ended = drag;
    drag = undefined;
    if (isPinch) {
      isPinch = touchEvent.touches.length > 0;
      clicksCountFrom = now() + LATE_CLICK_MS;
      return;
    }
    if (ended === undefined) return;
    const move = follow(ended, touchEvent.changedTouches[0]);
    if (ended.kind === undefined) return;
    clicksCountFrom = now() + LATE_CLICK_MS;
    letGo(ended, move);
  }

  function letGo(ended: Drag, move: Move): void {
    const speed = speedOf(ended.samples);
    const layer = stage();
    if (ended.kind === "down") {
      const limit = (layer?.clientHeight ?? 0) * CLOSE_PART;
      if (goesOn({ travel: Math.max(0, move.y), speed: speed.y, limit })) {
        close();
        return;
      }
    }
    const direction = move.x < 0 ? 1 : -1;
    const limit = (layer?.clientWidth ?? 0) * STEP_PART;
    const isStep =
      ended.kind === "sideways" &&
      hasNeighbour(direction) &&
      goesOn({ travel: move.x, speed: speed.x, limit });
    if (isStep) {
      step(direction);
      // The neighbour is the open picture now, so it starts from where the finger left it.
      settle(layer, { x: move.x + direction * slideWidth(layer), y: 0 });
      return;
    }
    settle(layer, undefined);
  }

  return {
    touchStarted,
    touchMoved,
    touchEnded,
    touchCancelled: () => {
      isPinch = false;
      springBack();
    },
    isLateClick: () => now() < clicksCountFrom,
  };
}

/** How far apart two pictures are: the width and the gap between them, as lightbox.css has it. */
function slideWidth(stage: HTMLElement | undefined): number {
  if (stage === undefined) return 0;
  const gap = Number.parseFloat(getComputedStyle(stage).columnGap);
  return stage.clientWidth + (Number.isNaN(gap) ? 0 : gap);
}

/** Puts the picture under the finger, at once. */
function place(stage: HTMLElement | undefined, offset: Move): void {
  stage?.setAttribute("data-dragged", "");
  moveTo(stage, offset);
}

function moveTo(stage: HTMLElement | undefined, offset: Move): void {
  if (stage === undefined) return;
  const away = stage.clientHeight === 0 ? 0 : Math.min(1, offset.y / stage.clientHeight);
  stage.style.setProperty("--drag-x", `${offset.x}px`);
  stage.style.setProperty("--drag-y", `${offset.y}px`);
  stage.closest<HTMLElement>("[data-lightbox]")?.style.setProperty("--drag-away", String(away));
}

/** Lets the picture move to its place from where it is, or from `start`. The time and the easing are in lightbox.css. */
function settle(stage: HTMLElement | undefined, start: Move | undefined): void {
  if (start !== undefined) place(stage, start);
  if (stage?.hasAttribute("data-dragged") !== true) return;
  // Reading the box draws the start. Only then may the picture move with a transition, or it jumps.
  stage.getBoundingClientRect();
  stage.removeAttribute("data-dragged");
  moveTo(stage, STILL);
}

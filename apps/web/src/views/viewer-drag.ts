import {
  beforeDrag,
  type DragKind,
  dragKind,
  glideEasing,
  goesOn,
  type Move,
  pullBehind,
  resisted,
  resistedPace,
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
  /** The viewer's layer as the finger came down. A viewer that closed and opened again has another. */
  layer: HTMLElement | undefined;
  /** The finger's way that would have brought the picture where the drag found it: none, unless it was still gliding. */
  base: Move;
  /** The finger's way before it counted as a drag. The picture does not make up for it, or it would hop. */
  before: Move;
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
  /** Whether a click now belongs to a drag or a pinch that just ended. */
  isLateClick: () => boolean;
}

/** An element that touches start on. */
interface TouchSource {
  addEventListener: (
    type: "touchmove" | "touchend" | "touchcancel",
    listener: (touchEvent: TouchEvent) => void,
    options?: { passive: boolean },
  ) => void;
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
    listenOn(touchEvent.target);
    // Also ends a drag whose end the phone never told of.
    springBack();
    isPinch = touchEvent.touches.length > 1;
    if (isPinch) return;
    const samples = [sampleOf(touchEvent.touches[0])];
    const started = { kind: undefined, samples, layer: stage(), base: STILL, before: STILL };
    drag = isLeftAlone(touchEvent) ? undefined : started;
  }

  /**
   * The rest of a touch goes to the element it started on, also when that left the page: a play button that gives way
   * to the video, a picture whose photo is gone. From there it no longer reaches the viewer, so it is heard there.
   */
  function listenOn(target: EventTarget | null): void {
    const isElement = target instanceof HTMLElement || target instanceof SVGElement;
    if (!isElement) return;
    const source: TouchSource = target;
    // Not passive: a drag tells the browser to leave the touch alone. Listening twice is listening once.
    source.addEventListener("touchmove", touchMoved, { passive: false });
    source.addEventListener("touchend", touchEnded);
    source.addEventListener("touchcancel", touchCancelled);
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
    if (running.kind === undefined) {
      running.kind = dragKind(move);
      running.base = baseOf(running.layer);
      running.before = beforeDrag(move);
    }
    return move;
  }

  /** A picture still on its way to its place is taken up where it is, or fast swiping would make it jump. */
  function baseOf(layer: HTMLElement | undefined): Move {
    const { x, y } = shownAt(layer);
    return { x: isResisted(x) ? pullBehind(x, widthOf(layer)) : x, y };
  }

  /** Whether there is nothing to go to on the side a picture moved this far would show. */
  function isResisted(x: number): boolean {
    return !hasNeighbour(x < 0 ? 1 : -1);
  }

  function touchMoved(touchEvent: TouchEvent): void {
    if (isOfAnother(touchEvent)) return;
    if (drag === undefined) return;
    if (isLeftAlone(touchEvent)) {
      springBack();
      return;
    }
    const move = follow(drag, touchEvent.touches[0]);
    if (drag.kind === undefined) return;
    // The browser then sends no click for this touch, a video under the finger takes no part, and the page stays still.
    if (touchEvent.cancelable) touchEvent.preventDefault();
    if (drag.kind !== "none") place(drag.layer, offsetOf(drag, move));
  }

  /** How far the picture would be from its place if it followed the finger all the way. */
  function wayOf(running: Drag, move: Move): Move {
    const { base, before } = running;
    const isDown = running.kind === "down";
    const x = isDown ? base.x : base.x + move.x - before.x;
    const y = isDown ? Math.max(0, base.y + move.y - before.y) : base.y;
    return { x, y };
  }

  function offsetOf(running: Drag, move: Move): Move {
    const { x, y } = wayOf(running, move);
    return { x: isResisted(x) ? resisted(x, widthOf(running.layer)) : x, y };
  }

  /** How fast the picture itself moves when the finger moves at this speed. */
  function pictureSpeed(running: Drag, finger: FingerMotion): Move {
    const { move, speed } = finger;
    const { x } = wayOf(running, move);
    const part = isResisted(x) ? resistedPace(x, widthOf(running.layer)) : 1;
    return { x: speed.x * part, y: speed.y };
  }

  function touchEnded(touchEvent: TouchEvent): void {
    if (isOfAnother(touchEvent)) return;
    const ended = drag;
    drag = undefined;
    if (isPinch) {
      isPinch = touchEvent.touches.length > 0;
      clicksCountFrom = now() + LATE_CLICK_MS;
      return;
    }
    // The viewer the drag began in is closed.
    if (ended === undefined || ended.layer !== stage()) return;
    const move = follow(ended, touchEvent.changedTouches[0]);
    if (ended.kind === undefined) return;
    clicksCountFrom = now() + LATE_CLICK_MS;
    letGo(ended, move);
  }

  function letGo(ended: Drag, move: Move): void {
    const speed = speedOf(ended.samples);
    const { layer } = ended;
    if (ended.kind === "down") {
      const limit = (layer?.clientHeight ?? 0) * CLOSE_PART;
      if (goesOn({ travel: Math.max(0, move.y), speed: speed.y, limit })) {
        close();
        return;
      }
    }
    const direction = move.x < 0 ? 1 : -1;
    const isStep =
      ended.kind === "sideways" &&
      hasNeighbour(direction) &&
      goesOn({ travel: move.x, speed: speed.x, limit: widthOf(layer) * STEP_PART });
    if (ended.kind === "none") return;
    const { x, y } = offsetOf(ended, move);
    const letGoSpeed = pictureSpeed(ended, { move, speed });
    if (isStep) {
      step(direction);
      // The neighbour is the open picture now, so it starts from where the finger left it.
      settle(layer, { start: { x: x + direction * slideWidth(layer), y }, speed: letGoSpeed });
      return;
    }
    settle(layer, { start: { x, y }, speed: letGoSpeed });
  }

  function touchCancelled(touchEvent: TouchEvent): void {
    if (isOfAnother(touchEvent)) return;
    isPinch = false;
    springBack();
  }

  return { touchStarted, isLateClick: () => now() < clicksCountFrom };
}

/** A touch on an element inside one touched before passes that one too; it was heard already. */
function isOfAnother(touchEvent: TouchEvent): boolean {
  return touchEvent.target !== touchEvent.currentTarget;
}

function widthOf(layer: HTMLElement | undefined): number {
  return layer?.clientWidth ?? 0;
}

/** How far the picture is from its place on the screen now, also halfway through a glide. */
function shownAt(layer: HTMLElement | undefined): Move {
  const around = layer?.parentElement?.getBoundingClientRect();
  if (layer === undefined || around === undefined) return STILL;
  const shown = layer.getBoundingClientRect();
  return { x: shown.x - around.x, y: shown.y - around.y };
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

interface FingerMotion {
  move: Move;
  speed: Move;
}

interface LetGo {
  start: Move;
  /** The picture's, in px per ms. */
  speed: Move;
}

/** Lets the picture move to its place from where it is, or from where and how fast it was let go. The time is in lightbox.css. */
function settle(stage: HTMLElement | undefined, from: LetGo | undefined): void {
  if (from !== undefined) place(stage, from.start);
  if (stage?.hasAttribute("data-dragged") !== true) return;
  // Reading the box draws the start. Only then may the picture move with a transition, or it jumps.
  stage.getBoundingClientRect();
  stage.removeAttribute("data-dragged");
  stage.style.setProperty("--glide-easing", easingOf(stage, from));
  moveTo(stage, STILL);
}

function easingOf(stage: HTMLElement, from: LetGo | undefined): string {
  const { start, speed } = from ?? { start: STILL, speed: STILL };
  const isDown = Math.abs(start.y) > Math.abs(start.x);
  const [way, pace] = isDown ? [start.y, speed.y] : [start.x, speed.x];
  const seconds = Number.parseFloat(getComputedStyle(stage).transitionDuration);
  return glideEasing({
    distance: Math.abs(way),
    speed: -Math.sign(way) * pace,
    duration: Number.isNaN(seconds) ? 0 : seconds * 1000,
  });
}

import { isPageZoomed } from "../utils/page-zoom";
import { glideEasing, goesOn, type Move, type Sample, speedOf } from "../utils/swipe";
import "./sheet-drag.css";

/** One finger that pulls a sheet down: the panel follows it, and letting go closes the sheet or springs it back. */

export interface SheetDragOptions {
  /** Whether the sheet may be dismissed now. */
  canDismiss: () => boolean;
  dismiss: () => void;
  now: () => number;
}

interface Drag {
  panel: HTMLElement;
  samples: Sample[];
  /** Whether the finger moved and the touch was taken from the browser. */
  isTaken: boolean;
}

/** An element that touches start on. */
interface TouchSource {
  addEventListener: (
    type: "touchend" | "touchcancel",
    listener: (touchEvent: TouchEvent) => void,
  ) => void;
}

/** Where a panel goes: `offset` px below its place. */
interface Place {
  panel: HTMLElement;
  offset: number;
}

/** The part of its content's height a sheet moves before it closes without a flick. */
const CLOSE_PART = 1 / 4;
/** How long after its time a glide counts as over when the browser never says so. */
const LATE_END_MS = 100;
/** The app takes a dismissed sheet off the page sooner than this. One still there then comes back. */
const GONE_WITHIN_MS = 300;
/** A finger here moves the cursor, selects text or opens the phone's own list. */
const FIELDS = [
  "textarea",
  "select",
  "input:not([type=checkbox],[type=radio],[type=button])",
  "[contenteditable]",
].join();

/** Without the padding below: on an iPhone that holds the keyboard. */
function contentHeight(panel: HTMLElement): number {
  return panel.clientHeight - (Number.parseFloat(getComputedStyle(panel).paddingBottom) || 0);
}

export function sheetDrag(dialog: HTMLDialogElement, options: SheetDragOptions): void {
  const { canDismiss, dismiss, now } = options;
  let drag: Drag | undefined;
  let isLeaving = false;

  function sampleOf(touch: Touch): Sample {
    return { x: touch.clientX, y: touch.clientY, at: now() };
  }

  function touchStarted(touchEvent: TouchEvent): void {
    if (isLeaving) return;
    // A second finger is a pinch, never a drag. Also ends a drag whose end the phone never told of.
    springBack();
    const { target, touches } = touchEvent;
    const isElement = target instanceof HTMLElement || target instanceof SVGElement;
    if (!isElement || touches.length !== 1) return;
    const panel = panelUnder(target, dialog);
    if (panel === undefined || !canDismiss()) return;
    drag = { panel, samples: [sampleOf(touches[0])], isTaken: false };
    // The end goes to the element the touch began on, also when a redraw took that off the page.
    const source: TouchSource = target;
    source.addEventListener("touchend", touchEnded);
    source.addEventListener("touchcancel", springBack);
  }

  function touchMoved(touchEvent: TouchEvent): void {
    if (drag === undefined) return;
    drag.samples.push(sampleOf(touchEvent.touches[0]));
    const { x, y } = travelOf(drag);
    if (!drag.isTaken) {
      if (x === 0 && y === 0) return;
      // Only the first move can be taken from the browser: up, sideways or a scroll already running stays with it.
      if (y <= Math.abs(x) || !touchEvent.cancelable) {
        drag = undefined;
        return;
      }
      drag.isTaken = true;
    }
    if (touchEvent.cancelable) touchEvent.preventDefault();
    dialog.setAttribute("data-dragged", "");
    moveTo({ panel: drag.panel, offset: Math.max(0, y) });
  }

  function touchEnded(touchEvent: TouchEvent): void {
    const ended = drag;
    if (ended === undefined) return;
    // A finger that rests before it lifts is no flick.
    ended.samples.push(sampleOf(touchEvent.changedTouches[0]));
    const travel = travelOf(ended).y;
    const speed = speedOf(ended.samples).y;
    const limit = contentHeight(ended.panel) * CLOSE_PART;
    const isClosing = ended.isTaken && travel > 0 && goesOn({ travel, speed, limit });
    if (!isClosing || !canDismiss()) {
      springBack();
      return;
    }
    drag = undefined;
    leave(ended.panel, { travel, speed });
  }

  function springBack(): void {
    const ended = drag;
    drag = undefined;
    if (ended?.isTaken === true) putBack(ended.panel);
  }

  function putBack(panel: HTMLElement): void {
    dialog.style.removeProperty("--glide-easing");
    glideTo({ panel, offset: 0 });
  }

  function leave(panel: HTMLElement, letGo: LetGo): void {
    const { travel, speed } = letGo;
    const height = panel.clientHeight;
    const duration = glideTime(panel);
    const distance = Math.max(0, height - travel);
    isLeaving = true;
    dialog.setAttribute("data-leaving", "");
    dialog.style.setProperty("--glide-easing", glideEasing({ distance, speed, duration }));
    glideTo({ panel, offset: height });
    if (duration === 0) {
      gone(panel);
      return;
    }
    const lateEnd = setTimeout(finish, duration + LATE_END_MS);
    panel.addEventListener("transitionend", ended);

    function ended(transition: TransitionEvent): void {
      if (transition.target === panel && transition.propertyName === "translate") finish();
    }

    function finish(): void {
      clearTimeout(lateEnd);
      panel.removeEventListener("transitionend", ended);
      gone(panel);
    }
  }

  /** The panel is off the screen. The sheet closes, unless it no longer can or its button led to another step in it. */
  function gone(panel: HTMLElement): void {
    if (dialog.isConnected && canDismiss()) dismiss();
    setTimeout(() => {
      isLeaving = false;
      dialog.removeAttribute("data-leaving");
      if (dialog.isConnected) putBack(panel);
    }, GONE_WITHIN_MS);
  }

  function glideTo(place: Place): void {
    // Reading the box draws the start. Only then may the panel move with a transition, or it jumps.
    place.panel.getBoundingClientRect();
    dialog.removeAttribute("data-dragged");
    moveTo(place);
  }

  function moveTo(place: Place): void {
    const { panel, offset } = place;
    const height = panel.clientHeight;
    const away = height === 0 ? 0 : Math.min(1, offset / height);
    dialog.style.setProperty("--sheet-drag", `${offset}px`);
    dialog.style.setProperty("--sheet-away", String(away));
  }

  dialog.addEventListener("touchstart", touchStarted, { passive: true });
  // Not passive, and here before any finger is: WebKit cannot cancel the first moves for a listener added during the touch.
  dialog.addEventListener("touchmove", touchMoved, { passive: false });
}

interface LetGo {
  /** How far the finger pulled the panel, in px. */
  travel: number;
  /** In px per ms. */
  speed: number;
}

/** The sheet's panel, when a finger on `target` may pull it: not zoomed, all at its top, nothing there that takes the finger itself. */
function panelUnder(target: Element, dialog: HTMLDialogElement): HTMLElement | undefined {
  const panel = target.closest<HTMLElement>(".ui-sheet");
  if (panel === null || panel.parentElement !== dialog) return undefined;
  if (isPageZoomed(window.visualViewport ?? undefined)) return undefined;
  if (target.closest(FIELDS) !== null) return undefined;
  const around = [...dialog.querySelectorAll("*")].filter((part) => part.contains(target));
  return [dialog, ...around].some(keepsTouch) ? undefined : panel;
}

/** Whether a finger on it scrolls it back up first, or is its own to follow, as where a picture is cropped. */
function keepsTouch(part: Element): boolean {
  return part.scrollTop > 0 || getComputedStyle(part).touchAction === "none";
}

function travelOf(drag: Drag): Move {
  const { samples } = drag;
  const [first] = samples;
  const last = samples.at(-1) ?? first;
  return { x: last.x - first.x, y: last.y - first.y };
}

/** The panel's glide in ms; 0 with reduced motion. */
function glideTime(panel: HTMLElement): number {
  const seconds = Number.parseFloat(getComputedStyle(panel).transitionDuration);
  return Number.isNaN(seconds) ? 0 : seconds * 1000;
}

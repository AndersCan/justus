/** One finger on a handle: it must stay still for a moment, then slide the handle along its track to the end. */

/** How long the finger rests on the handle before the handle comes along. */
export const HOLD_MS = 700;
/** A resting finger moves this much by itself. */
const STILL_PX = 12;
/** Further above or below the track than this is not a slide along it. */
const OFF_TRACK_PX = 80;

type Press = Pick<PointerEvent, "pointerId" | "isPrimary" | "button" | "clientX" | "clientY">;

interface Track {
  dataset: DOMStringMap;
  style: Pick<CSSStyleDeclaration, "setProperty" | "removeProperty">;
}

export interface HoldSlideOptions {
  /** The track while it is on the page. */
  track: () => Track | undefined;
  /** How far the handle can go. */
  length: () => number;
  reachedEnd: () => void;
  after: (ms: number, run: () => void) => void;
}

interface Slide {
  pointerId: number;
  from: { x: number; y: number };
  isHeld: boolean;
}

/** Any second finger, a finger that leaves the track or lets go early puts the handle back. */
export function holdSlide(options: HoldSlideOptions) {
  let slide: Slide | undefined;

  function putBack(): void {
    slide = undefined;
    const track = options.track();
    delete track?.dataset.holdSlide;
    track?.style.removeProperty("--slide");
  }

  /** A finger came down on the handle. */
  function handlePressed(press: Press): void {
    putBack();
    // Not primary: another finger was on the screen first.
    if (!press.isPrimary || press.button !== 0) return;
    const from = { x: press.clientX, y: press.clientY };
    const started = { pointerId: press.pointerId, from, isHeld: false };
    slide = started;
    showStep("holding");
    options.after(HOLD_MS, () => {
      if (slide !== started) return;
      started.isHeld = true;
      showStep("sliding");
    });
  }

  function showStep(step: "holding" | "sliding"): void {
    const track = options.track();
    if (track !== undefined) track.dataset.holdSlide = step;
  }

  /** A finger came down anywhere on the page. */
  function pagePressed(press: Press): void {
    if (slide !== undefined && press.pointerId !== slide.pointerId) putBack();
  }

  function moved(press: Press): void {
    if (slide === undefined || press.pointerId !== slide.pointerId) return;
    const across = press.clientX - slide.from.x;
    const down = Math.abs(press.clientY - slide.from.y);
    const isStill = Math.hypot(across, down) <= STILL_PX;
    if (!slide.isHeld) {
      if (!isStill) putBack();
      return;
    }
    if (down > OFF_TRACK_PX) {
      putBack();
      return;
    }
    const length = options.length();
    if (length > 0 && across >= length) {
      putBack();
      options.reachedEnd();
      return;
    }
    const shown = Math.max(0, across);
    options.track()?.style.setProperty("--slide", `${shown}px`);
  }

  function lifted(press: Press): void {
    if (press.pointerId === slide?.pointerId) putBack();
  }

  return { handlePressed, pagePressed, moved, lifted };
}

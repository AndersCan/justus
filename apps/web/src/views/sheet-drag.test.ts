// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { sheetDrag } from "./sheet-drag";

/** A finger's place, and how long after the one before it gets there. */
interface Point {
  x: number;
  y: number;
  after?: number;
  /** The browser scrolls already, and no longer lets go of the touch. */
  isScrolling?: boolean;
}

interface TouchOptions {
  points: Point[];
  lifted?: Point[];
  cancelable?: boolean;
}

interface PhoneOptions {
  /** What the finger is on, inside the panel. */
  content?: string;
  /** Whether the app takes the dismissed sheet off the page. */
  isTakenOff?: boolean;
  /** The time of the panel's glide. */
  glide?: string;
  /** What is below the content, in px, such as an iPhone's keyboard. */
  below?: number;
}

const START: Point = { x: 200, y: 400 };
const PANEL_HEIGHT = 400;
const AT_REST = { offset: "0px", isDragged: false };

/** A sheet 400 px high with a finger on `[data-finger]`, and a clock the test moves. */
function phone(options: PhoneOptions = {}) {
  const {
    content = "<p data-finger>Ben</p>",
    isTakenOff = true,
    glide = "0.3s",
    below = 0,
  } = options;
  const dialog = document.createElement("dialog");
  dialog.innerHTML = `<div class="ui-sheet" style="transition-duration: ${glide}; padding-bottom: ${below}px">${content}</div>`;
  document.body.append(dialog);
  const panel = dialog.querySelector(".ui-sheet");
  const finger = dialog.querySelector("[data-finger]");
  if (panel === null || finger === null) throw new Error("the sheet has no panel or no finger");
  Object.defineProperty(panel, "clientHeight", { value: PANEL_HEIGHT });
  const may = { dismiss: true };
  let clock = 1000;
  let dismissals = 0;
  sheetDrag(dialog, {
    canDismiss: () => may.dismiss,
    dismiss: () => {
      dismissals += 1;
      if (isTakenOff) dialog.remove();
    },
    now: () => clock,
  });

  /** True when the browser is told to leave the touch alone. */
  function touch(type: string, fingers: TouchOptions): boolean {
    const { points, lifted = [], cancelable = true } = fingers;
    const event = new Event(type, { bubbles: true, cancelable });
    const touches = points.map(({ x, y }) => ({ clientX: x, clientY: y }));
    const changedTouches = lifted.map(({ x, y }) => ({ clientX: x, clientY: y }));
    finger?.dispatchEvent(Object.assign(event, { touches, changedTouches }));
    return event.defaultPrevented;
  }

  function press(...points: Point[]) {
    return touch("touchstart", { points });
  }

  function move(point: Point) {
    clock += point.after ?? 200;
    return touch("touchmove", { points: [point], cancelable: point.isScrolling !== true });
  }

  function lift(point: Point) {
    clock += point.after ?? 200;
    return touch("touchend", { points: [], lifted: [point] });
  }

  function place() {
    const offset = dialog.style.getPropertyValue("--sheet-drag");
    return { offset, isDragged: dialog.hasAttribute("data-dragged") };
  }

  function glideEnds() {
    const ended = new Event("transitionend", { bubbles: true });
    panel?.dispatchEvent(Object.assign(ended, { propertyName: "translate" }));
  }

  return {
    dialog,
    finger,
    may,
    press,
    move,
    lift,
    place,
    glideEnds,
    cancel: () => touch("touchcancel", { points: [] }),
    dismissals: () => dismissals,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe("a finger that pulls a sheet down", () => {
  test("moves the panel with it, never above its place, and the browser leaves the touch alone", () => {
    const { press, move, place } = phone();
    press(START);
    expect(move({ x: 205, y: 460 })).toBe(true);
    expect(place()).toEqual({ offset: "60px", isDragged: true });
    expect(move({ x: 205, y: 300 })).toBe(true);
    expect(place()).toEqual({ offset: "0px", isDragged: true });
  });

  test("lets go past a quarter of the height: the panel glides off, then the sheet is dismissed once", () => {
    const { press, move, lift, place, glideEnds, dismissals } = phone();
    press(START);
    move({ x: 200, y: 520 });
    lift({ x: 200, y: 520 });
    expect({ ...place(), dismissals: dismissals() }).toEqual({
      offset: "400px",
      isDragged: false,
      dismissals: 0,
    });
    glideEnds();
    vi.runAllTimers();
    expect(dismissals()).toBe(1);
  });

  test("goes past a quarter of its content only, not of the keyboard below that", () => {
    const { press, move, lift, place } = phone({ below: 200 });
    press(START);
    move({ x: 200, y: 440 });
    lift({ x: 200, y: 440 });
    expect(place()).toEqual({ offset: "0px", isDragged: false });
    press(START);
    move({ x: 200, y: 460 });
    lift({ x: 200, y: 460 });
    expect(place()).toEqual({ offset: "400px", isDragged: false });
  });

  test("dismisses also when the browser never says the glide is over", () => {
    const { press, move, lift, dismissals } = phone();
    press(START);
    move({ x: 200, y: 520 });
    lift({ x: 200, y: 520 });
    vi.advanceTimersByTime(400);
    expect(dismissals()).toBe(1);
  });

  test("dismisses at once when nothing may glide", () => {
    const { press, move, lift, dismissals } = phone({ glide: "0s" });
    press(START);
    move({ x: 200, y: 520 });
    lift({ x: 200, y: 520 });
    expect(dismissals()).toBe(1);
  });

  test("closes on a short flick, not on a short pull or one that rests first", () => {
    const flicked = phone();
    flicked.press(START);
    flicked.move({ x: 200, y: 420, after: 20 });
    flicked.move({ x: 200, y: 450, after: 20 });
    flicked.lift({ x: 200, y: 450, after: 5 });
    expect(flicked.place().offset).toBe("400px");

    const rested = phone();
    rested.press(START);
    rested.move({ x: 200, y: 420, after: 20 });
    rested.move({ x: 200, y: 450, after: 20 });
    rested.lift({ x: 200, y: 450, after: 600 });
    vi.runAllTimers();
    expect({ ...rested.place(), dismissals: rested.dismissals() }).toEqual({
      ...AT_REST,
      dismissals: 0,
    });
  });

  test("comes back when a second finger joins, or the phone takes the touch away", () => {
    const { press, move, place, cancel } = phone();
    press(START);
    move({ x: 200, y: 520 });
    press(START, { x: 260, y: 400 });
    expect(place()).toEqual(AT_REST);
    press(START);
    move({ x: 200, y: 520 });
    cancel();
    expect(place()).toEqual(AT_REST);
  });

  test("closes also when a redraw took what is under the finger off the page", () => {
    const { finger, press, move, lift, place } = phone();
    press(START);
    move({ x: 200, y: 520 });
    finger?.remove();
    lift({ x: 200, y: 520 });
    expect(place().offset).toBe("400px");
  });
});

describe("a sheet that cannot be dismissed", () => {
  test("does not move", () => {
    const { may, press, move, place } = phone();
    may.dismiss = false;
    press(START);
    expect(move({ x: 200, y: 520 })).toBe(false);
    expect(place()).toEqual({ offset: "", isDragged: false });
  });

  test("comes back when that began during the pull", () => {
    const { may, press, move, lift, place, dismissals } = phone();
    press(START);
    move({ x: 200, y: 520 });
    may.dismiss = false;
    lift({ x: 200, y: 520 });
    vi.runAllTimers();
    expect({ ...place(), dismissals: dismissals() }).toEqual({ ...AT_REST, dismissals: 0 });
  });

  test("comes back when it is still there after its button was pressed, and can be pulled again", () => {
    const { press, move, lift, place, glideEnds, dismissals } = phone({ isTakenOff: false });
    press(START);
    move({ x: 200, y: 520 });
    lift({ x: 200, y: 520 });
    glideEnds();
    expect({ ...place(), dismissals: dismissals() }).toEqual({
      offset: "400px",
      isDragged: false,
      dismissals: 1,
    });
    vi.runAllTimers();
    expect(place()).toEqual(AT_REST);
    press(START);
    expect(move({ x: 200, y: 460 })).toBe(true);
  });
});

describe("a touch the sheet leaves to the browser", () => {
  test("a tap", () => {
    const { press, move, lift, place } = phone();
    const prevented = [press(START), move(START), lift(START)];
    expect(prevented).toEqual([false, false, false]);
    expect(place()).toEqual({ offset: "", isDragged: false });
  });

  test.each([
    ["up", { x: 200, y: 340 }],
    ["sideways", { x: 280, y: 440 }],
  ])("one that starts %s, also when it turns down later", (_way, first) => {
    const { press, move } = phone();
    press(START);
    expect([move(first), move({ x: 200, y: 560 })]).toEqual([false, false]);
  });

  test("a scroll that is already running", () => {
    const { press, move, place } = phone();
    press(START);
    move({ x: 200, y: 520, isScrolling: true });
    expect(place()).toEqual({ offset: "", isDragged: false });
  });

  test("one in a list that is scrolled, until it is back at its top", () => {
    const content = "<ul data-list><li data-finger>Ben</li></ul>";
    const { dialog, press, move } = phone({ content });
    const list = dialog.querySelector("[data-list]");
    if (list === null) throw new Error("the sheet has no list");
    list.scrollTop = 30;
    press(START);
    expect(move({ x: 200, y: 520 })).toBe(false);
    list.scrollTop = 0;
    press(START);
    expect(move({ x: 200, y: 520 })).toBe(true);
  });

  test("one on a sheet higher than the screen that is scrolled", () => {
    const { dialog, press, move } = phone();
    dialog.scrollTop = 30;
    press(START);
    expect(move({ x: 200, y: 520 })).toBe(false);
  });

  test.each([
    ["a text field", '<input type="text" data-finger />'],
    ["a longer text", "<textarea data-finger></textarea>"],
    ["a list of choices", "<select data-finger></select>"],
    ["what has its own drag", '<div style="touch-action: none"><p data-finger>x</p></div>'],
  ])("one on %s", (_name, content) => {
    const { press, move } = phone({ content });
    press(START);
    expect(move({ x: 200, y: 520 })).toBe(false);
  });

  test("not one on a tick box: the whole sheet can be pulled there", () => {
    const { press, move } = phone({ content: '<input type="checkbox" data-finger />' });
    press(START);
    expect(move({ x: 200, y: 520 })).toBe(true);
  });
});

// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test } from "vite-plus/test";
import { type StepDirection, viewerDrag } from "./viewer-drag";

/** A finger's place, and how long after the one before it gets there. */
interface Point {
  x: number;
  y: number;
  after?: number;
}

interface Fingers {
  points: Point[];
  lifted?: Point[];
}

const START: Point = { x: 200, y: 400 };

interface PhoneOptions {
  neighbours?: StepDirection[];
  isLeftAlone?: () => boolean;
}

/** The viewer on a phone of 390 by 844, with a clock the test moves. */
function phone(options: PhoneOptions = {}) {
  const { neighbours = [-1, 1], isLeftAlone = () => false } = options;
  const viewer = document.createElement("div");
  viewer.setAttribute("data-lightbox", "");
  const stage = document.createElement("div");
  Object.defineProperties(stage, { clientWidth: { value: 390 }, clientHeight: { value: 844 } });
  viewer.append(stage);
  document.body.append(viewer);
  const done: string[] = [];
  let clock = 1000;
  const drag = viewerDrag({
    stage: () => stage,
    hasNeighbour: (direction) => neighbours.includes(direction),
    step: (direction) => void done.push(`step ${direction}`),
    close: () => void done.push("close"),
    isLeftAlone,
    now: () => clock,
  });

  function touch(type: string, fingers: Fingers): TouchEvent {
    const { points, lifted = [] } = fingers;
    const event = new Event(type, { cancelable: true });
    const touches = points.map(({ x, y }) => ({ clientX: x, clientY: y }));
    const changedTouches = lifted.map(({ x, y }) => ({ clientX: x, clientY: y }));
    return Object.assign(event, { touches, changedTouches }) as unknown as TouchEvent;
  }

  function press(...points: Point[]) {
    drag.touchStarted(touch("touchstart", { points }));
  }

  /** Moves there; true when the browser is told to leave the touch alone. */
  function move(point: Point): boolean {
    clock += point.after ?? 200;
    const event = touch("touchmove", { points: [point] });
    drag.touchMoved(event);
    return event.defaultPrevented;
  }

  function lift(point: Point, left: Point[] = []) {
    clock += point.after ?? 200;
    drag.touchEnded(touch("touchend", { points: left, lifted: [point] }));
  }

  function place() {
    const { style } = stage;
    const x = style.getPropertyValue("--drag-x");
    const y = style.getPropertyValue("--drag-y");
    return { x, y, isDragged: stage.hasAttribute("data-dragged") };
  }

  return { drag, done, press, move, lift, place, wait: (ms: number) => (clock += ms) };
}

const AT_REST = { x: "0px", y: "0px", isDragged: false };

beforeEach(() => {
  document.body.replaceChildren();
});
afterEach(() => {
  document.body.replaceChildren();
});

describe("a drag to the side", () => {
  test("moves the picture with the finger, and the browser leaves the touch alone", () => {
    const { press, move, place } = phone();
    press(START);
    const isPrevented = move({ x: 140, y: 405 });
    expect({ isPrevented, ...place() }).toEqual({
      isPrevented: true,
      x: "-60px",
      y: "0px",
      isDragged: true,
    });
  });

  test.each<[string, Point, string[]]>([
    ["slowly past a third of the screen goes to the next", { x: 60, y: 400 }, ["step 1"]],
    ["the other way goes to the one before", { x: 340, y: 400 }, ["step -1"]],
    ["slowly and shorter springs back", { x: 80, y: 400 }, []],
  ])("%s", (_name, end, expected) => {
    const { done, press, move, lift, place } = phone();
    press(START);
    move(end);
    lift(end);
    expect({ done, place: place() }).toEqual({ done: expected, place: AT_REST });
  });

  test("a quick flick goes on before a third", () => {
    const { done, press, move, lift } = phone();
    press(START);
    move({ x: 160, y: 400, after: 40 });
    lift({ x: 150, y: 400, after: 10 });
    expect(done).toEqual(["step 1"]);
  });

  test("a flick back keeps the picture", () => {
    const { done, press, move, lift } = phone();
    press(START);
    move({ x: 20, y: 400 });
    lift({ x: 60, y: 400, after: 50 });
    expect(done).toEqual([]);
  });

  test("at the end it follows less and springs back", () => {
    const { done, press, move, lift, place } = phone({ neighbours: [-1] });
    press(START);
    move({ x: 0, y: 400 });
    const pulled = Number.parseFloat(place().x);
    lift({ x: 0, y: 400, after: 10 });
    expect({ isLess: pulled < 0 && pulled > -100, done, place: place() }).toEqual({
      isLess: true,
      done: [],
      place: AT_REST,
    });
  });
});

describe("a drag down", () => {
  test("moves the picture down, and the page shows through more and more", () => {
    const { press, move, place } = phone();
    press(START);
    move({ x: 210, y: 611 });
    const viewer = document.querySelector<HTMLElement>("[data-lightbox]");
    expect({ ...place(), away: viewer?.style.getPropertyValue("--drag-away") }).toEqual({
      x: "0px",
      y: "211px",
      isDragged: true,
      away: "0.25",
    });
  });

  test.each<[string, Point, string[]]>([
    ["past a seventh of the screen closes", { x: 200, y: 530 }, ["close"]],
    ["shorter springs back", { x: 200, y: 500 }, []],
    ["up does nothing", { x: 200, y: 100 }, []],
  ])("%s", (_name, end, expected) => {
    const { done, press, move, lift } = phone();
    press(START);
    move(end);
    lift(end);
    expect(done).toEqual(expected);
  });
});

describe("a touch that is not a drag", () => {
  test("a finger that hardly moves is a tap", () => {
    const { drag, done, press, move, lift } = phone();
    press(START);
    const isPrevented = move({ x: 204, y: 403, after: 20 });
    lift({ x: 204, y: 403, after: 20 });
    expect({ isPrevented, done, isLate: drag.isLateClick() }).toEqual({
      isPrevented: false,
      done: [],
      isLate: false,
    });
  });

  test("a second finger lets the picture go, and nothing steps until both are up", () => {
    const { drag, done, press, move, lift, place } = phone();
    press(START);
    move({ x: 100, y: 400 });
    press({ x: 100, y: 400 }, { x: 300, y: 400 });
    const afterSecond = place();
    move({ x: 10, y: 400 });
    lift({ x: 10, y: 400 }, [{ x: 300, y: 400 }]);
    lift({ x: 300, y: 400 });
    expect({ afterSecond, done, isLate: drag.isLateClick() }).toEqual({
      afterSecond: AT_REST,
      done: [],
      isLate: true,
    });
    press(START);
    move({ x: 20, y: 400 });
    lift({ x: 20, y: 400 });
    expect(done).toEqual(["step 1"]);
  });

  test("one on the video's own controls stays with them", () => {
    const { done, press, move, lift, place } = phone({ isLeftAlone: () => true });
    press(START);
    const isPrevented = move({ x: 20, y: 400 });
    lift({ x: 20, y: 400 });
    expect({ isPrevented, done, x: place().x }).toEqual({ isPrevented: false, done: [], x: "" });
  });

  test("one the phone takes away springs back", () => {
    const { drag, done, press, move, place } = phone();
    press(START);
    move({ x: 20, y: 400 });
    drag.touchCancelled();
    expect({ done, place: place() }).toEqual({ done: [], place: AT_REST });
  });
});

describe("the click after a drag", () => {
  function dragged() {
    const viewer = phone();
    viewer.press(START);
    viewer.move({ x: 20, y: 400 });
    viewer.lift({ x: 20, y: 400 });
    return viewer;
  }

  test("is late for a moment", () => {
    const { drag, wait } = dragged();
    const atOnce = drag.isLateClick();
    wait(350);
    expect([atOnce, drag.isLateClick()]).toEqual([true, false]);
  });

  test("counts when a new touch ends in it", () => {
    const { drag, press } = dragged();
    press(START);
    expect(drag.isLateClick()).toBe(false);
  });
});

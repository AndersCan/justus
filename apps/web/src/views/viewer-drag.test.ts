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
  stage.style.transitionDuration = "0.325s";
  Object.defineProperties(stage, { clientWidth: { value: 390 }, clientHeight: { value: 844 } });
  const finger = document.createElement("span");
  stage.append(finger);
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

  viewer.addEventListener("touchstart", drag.touchStarted);

  function touch(type: string, fingers: Fingers): Event {
    const { points, lifted = [] } = fingers;
    const event = new Event(type, { bubbles: true, cancelable: true });
    const touches = points.map(({ x, y }) => ({ clientX: x, clientY: y }));
    const changedTouches = lifted.map(({ x, y }) => ({ clientX: x, clientY: y }));
    finger.dispatchEvent(Object.assign(event, { touches, changedTouches }));
    return event;
  }

  function press(...points: Point[]) {
    touch("touchstart", { points });
  }

  /** Moves there; true when the browser is told to leave the touch alone. */
  function move(point: Point): boolean {
    clock += point.after ?? 200;
    return touch("touchmove", { points: [point] }).defaultPrevented;
  }

  function lift(point: Point, left: Point[] = []) {
    clock += point.after ?? 200;
    touch("touchend", { points: left, lifted: [point] });
  }

  function place() {
    const { style } = stage;
    const x = style.getPropertyValue("--drag-x");
    const y = style.getPropertyValue("--drag-y");
    return { x, y, isDragged: stage.hasAttribute("data-dragged") };
  }

  function cancel() {
    touch("touchcancel", { points: [] });
  }

  /** Where a glide that is still running has the picture. */
  function glideAt(x: number) {
    stage.getBoundingClientRect = () => new DOMRect(x, 0, 390, 844);
  }

  function wait(ms: number) {
    clock += ms;
  }

  /** How fast the glide starts, against its average speed. */
  function glideStart(): number {
    const [leave, rise] = stage.style.getPropertyValue("--glide-easing").match(/[\d.]+/g) ?? [];
    return Number(rise) / Number(leave);
  }

  return { drag, done, finger, press, move, lift, cancel, glideAt, glideStart, place, wait };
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
    const isPrevented = move({ x: 130, y: 405 });
    expect({ isPrevented, ...place() }).toEqual({
      isPrevented: true,
      x: "-60px",
      y: "0px",
      isDragged: true,
    });
  });

  test("starts from its place: the way that made it a drag is not made up for", () => {
    const { press, move, place } = phone();
    press(START);
    move({ x: 189, y: 400, after: 16 });
    const first = place().x;
    move({ x: 180, y: 400, after: 16 });
    expect([first, place().x]).toEqual(["-1px", "-10px"]);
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

describe("the glide after a flick back", () => {
  /** The finger pulls 70 px to the right, 60 of them as a drag, and flicks back 20 px at 0.5 px per ms. */
  function flickedBack(neighbours: StepDirection[]) {
    const { press, move, lift, glideStart } = phone({ neighbours });
    press(START);
    move({ x: 270, y: 400 });
    move({ x: 270, y: 400 });
    lift({ x: 250, y: 400, after: 40 });
    return glideStart();
  }

  test("starts at the finger's speed where the picture kept up with it", () => {
    // 0.5 px per ms over the 40 px left, in 325 ms.
    expect(flickedBack([-1, 1])).toBeCloseTo((0.5 * 325) / 40, 1);
  });

  test("starts at the picture's own speed where it followed less", () => {
    // 40 px of the finger moved the picture 20.8 px, and there at 0.49 of the finger's speed.
    expect(flickedBack([1])).toBeCloseTo((0.5 * 0.493 * 325) / 20.8, 1);
  });
});

describe("a drag while the picture still glides", () => {
  test("takes it up where it is and moves it with the finger", () => {
    const { press, move, glideAt, place } = phone();
    glideAt(100);
    press(START);
    move({ x: 188, y: 400, after: 16 });
    const first = place().x;
    move({ x: 80, y: 400, after: 16 });
    expect([first, place().x]).toEqual(["98px", "-10px"]);
  });

  test("goes on to the next one when flicked", () => {
    const { done, press, move, lift, glideAt } = phone();
    glideAt(100);
    press(START);
    move({ x: 160, y: 400, after: 40 });
    lift({ x: 150, y: 400, after: 10 });
    expect(done).toEqual(["step 1"]);
  });

  test("does not jump at the end either, where the picture follows less", () => {
    const { press, move, glideAt, place } = phone({ neighbours: [-1] });
    glideAt(-60);
    press(START);
    move({ x: 211, y: 400, after: 16 });
    const x = Number.parseFloat(place().x);
    expect(x > -60 && x < -49).toBe(true);
  });
});

describe("a step grabbed while the picture springs back", () => {
  /** Grabbed 100 px to the right of its place, the finger moves on to the next picture and goes. */
  function steppedOn(neighbours: StepDirection[]) {
    const { press, move, lift, glideAt, glideStart, done } = phone({ neighbours });
    glideAt(100);
    press(START);
    move({ x: 190, y: 400, after: 200 });
    move({ x: 150, y: 400, after: 4 });
    lift({ x: 140, y: 400, after: 4 });
    return { glideStart: glideStart(), done };
  }

  test("starts at the finger's speed, 6.25 px per ms, whatever the neighbours are", () => {
    const oneNeighbour = steppedOn([1]);
    const bothNeighbours = steppedOn([-1, 1]);
    expect(oneNeighbour.done).toEqual(["step 1"]);
    // Over 325 ms, the step is 390 + 84 px with one neighbour (the picture sits 84 px off its place) and 390 + 50 px with both.
    expect(oneNeighbour.glideStart).toBeCloseTo((6.25 * 325) / 474, 1);
    expect(bothNeighbours.glideStart).toBeCloseTo((6.25 * 325) / 440, 1);
  });
});

describe("a drag down", () => {
  test("moves the picture down, and the page shows through more and more", () => {
    const { press, move, place } = phone();
    press(START);
    move({ x: 210, y: 621 });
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

  test("the next touch settles a drag whose end never came", () => {
    const { press, move, place } = phone();
    press(START);
    move({ x: 20, y: 400 });
    press(START);
    expect(place()).toEqual(AT_REST);
  });

  test("one the phone takes away springs back", () => {
    const { done, press, move, cancel, place } = phone();
    press(START);
    move({ x: 20, y: 400 });
    cancel();
    expect({ done, place: place() }).toEqual({ done: [], place: AT_REST });
  });
});

describe("a drag up", () => {
  test("keeps the page behind still", () => {
    const { press, move, place } = phone();
    press(START);
    const isPrevented = move({ x: 200, y: 300 });
    expect({ isPrevented, x: place().x }).toEqual({ isPrevented: true, x: "" });
  });
});

describe("a drag whose element leaves the page", () => {
  test("still follows the finger and goes on", () => {
    const { done, finger, press, move, lift, place } = phone();
    press(START);
    move({ x: 150, y: 400 });
    finger.remove();
    move({ x: 60, y: 400 });
    const followed = place().x;
    lift({ x: 60, y: 400 });
    expect({ followed, done, place: place() }).toEqual({
      followed: "-130px",
      done: ["step 1"],
      place: AT_REST,
    });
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

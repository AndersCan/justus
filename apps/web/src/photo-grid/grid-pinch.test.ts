// @vitest-environment happy-dom
import { html, render } from "lit-html";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import {
  followPinches,
  gridPinch,
  type GridStepAsk,
  PINCH_STEP,
  type StepGrid,
  stepOfSpread,
  WHEEL_REST_MS,
  WHEEL_STEP_PX,
  wheelPx,
} from "./grid-pinch";

type Point = [number, number];

/** Touches as the browser lists them: only the coordinates are read. */
function fingers(points: Point[]) {
  return points.map(([x, y]) => ({ clientX: x, clientY: y }));
}

interface SendOptions {
  type: string;
  /** Written onto the event as its own properties, as the browser's event carries them. */
  fields: Record<string, unknown>;
  cancelable?: boolean;
}

/** Sends one event; returns false when it was defaultPrevented. */
function send(target: EventTarget, options: SendOptions): boolean {
  const { type, fields, cancelable = true } = options;
  const event = new Event(type, { cancelable, bubbles: true });
  for (const [key, value] of Object.entries(fields)) {
    Object.defineProperty(event, key, { value });
  }
  return target.dispatchEvent(event);
}

/** A grid step taker that records each ask and answers from a queue; `true` when the queue is empty. */
function fakeStepGrid() {
  const asks: GridStepAsk[] = [];
  const answers: boolean[] = [];
  const stepGrid: StepGrid = (ask) => {
    asks.push(ask);
    return answers.shift() ?? true;
  };
  return { stepGrid, asks, answers };
}

interface TouchOptions {
  type: string;
  points: Point[];
}

interface GestureOptions {
  type: string;
  scale: number;
  clientX?: number;
  clientY?: number;
}

describe("stepOfSpread", () => {
  it("asks bigger from PINCH_STEP up, smaller from 1 / PINCH_STEP down, and nothing between", () => {
    expect(stepOfSpread(PINCH_STEP)).toBe("bigger");
    expect(stepOfSpread(2)).toBe("bigger");
    expect(stepOfSpread(1 / PINCH_STEP)).toBe("smaller");
    expect(stepOfSpread(0.5)).toBe("smaller");
    expect(stepOfSpread(1)).toBeUndefined();
    expect(stepOfSpread(1.2)).toBeUndefined();
    expect(stepOfSpread(0)).toBeUndefined();
    expect(stepOfSpread(Number.NaN)).toBeUndefined();
    expect(stepOfSpread(Number.POSITIVE_INFINITY)).toBeUndefined();
  });
});

describe("wheelPx", () => {
  it("reads pixels as they are, lines as 16 px and pages as the window height", () => {
    Object.defineProperty(window, "innerHeight", { value: 800, configurable: true });
    expect(wheelPx({ deltaY: 12, deltaMode: 0 })).toBe(12);
    expect(wheelPx({ deltaY: 3, deltaMode: 1 })).toBe(48);
    expect(wheelPx({ deltaY: 0.5, deltaMode: 2 })).toBe(400);
  });
});

describe("followPinches", () => {
  let grid: HTMLElement;
  let controller: AbortController;
  let fake: ReturnType<typeof fakeStepGrid>;

  beforeEach(() => {
    Object.defineProperty(window, "visualViewport", { value: { scale: 1 }, configurable: true });
    document.body.innerHTML = "";
    grid = document.createElement("div");
    document.body.appendChild(grid);
    controller = new AbortController();
    fake = fakeStepGrid();
    followPinches(grid, { stepGrid: fake.stepGrid, signal: controller.signal });
  });

  afterEach(() => {
    controller.abort();
    document.body.innerHTML = "";
  });

  function touch(options: TouchOptions): boolean {
    return send(grid, { type: options.type, fields: { touches: fingers(options.points) } });
  }

  /** One ctrl+scroll (or plain scroll) on the grid, at the mouse position (7, 8). */
  function wheel(deltaY: number, timeStamp: number, ctrlKey = true): boolean {
    return send(grid, {
      type: "wheel",
      fields: { ctrlKey, deltaY, deltaMode: 0, clientX: 7, clientY: 8, timeStamp },
    });
  }

  function gesture(options: GestureOptions): boolean {
    const { type, scale, clientX = 50, clientY = 60 } = options;
    return send(grid, { type, fields: { scale, clientX, clientY } });
  }

  function lastAsk(): GridStepAsk | undefined {
    return fake.asks[fake.asks.length - 1];
  }

  it("touch: one finger does nothing; a second finger takes the base; a third ends the pinch", () => {
    expect(touch({ type: "touchstart", points: [[100, 100]] })).toBe(true);
    expect(touch({ type: "touchmove", points: [[100, 100]] })).toBe(true);

    expect(
      touch({
        type: "touchstart",
        points: [
          [100, 100],
          [200, 100],
        ],
      }),
    ).toBe(false);

    // Distance 130 against base 100 is 1.3: a step at the midpoint. It was taken, so 130 is the new base.
    expect(
      touch({
        type: "touchmove",
        points: [
          [100, 100],
          [230, 100],
        ],
      }),
    ).toBe(false);
    expect(fake.asks).toEqual([{ grid, step: "bigger", at: { x: 165, y: 100 } }]);

    // A third finger ends the pinch: the next two-finger move is the browser's.
    expect(
      touch({
        type: "touchstart",
        points: [
          [100, 100],
          [230, 100],
          [150, 300],
        ],
      }),
    ).toBe(true);
    expect(
      touch({
        type: "touchmove",
        points: [
          [100, 100],
          [90, 100],
        ],
      }),
    ).toBe(true);
    expect(fake.asks).toHaveLength(1);
  });

  it("touch: a step that is not taken keeps the base, so the next move asks again", () => {
    touch({
      type: "touchstart",
      points: [
        [100, 100],
        [200, 100],
      ],
    });

    fake.answers.push(false);
    expect(
      touch({
        type: "touchmove",
        points: [
          [100, 100],
          [150, 100],
        ],
      }),
    ).toBe(false);
    expect(fake.asks).toEqual([{ grid, step: "smaller", at: { x: 125, y: 100 } }]);

    // Still 50 against base 100: the same ask comes again.
    expect(
      touch({
        type: "touchmove",
        points: [
          [100, 100],
          [150, 100],
        ],
      }),
    ).toBe(false);
    expect(fake.asks).toHaveLength(2);
    expect(lastAsk()).toEqual({ grid, step: "smaller", at: { x: 125, y: 100 } });
  });

  it("touch: a touched tile that left the page still tells of the pinch, and of its end", () => {
    const tile = document.createElement("figure");
    tile.dataset.photoTile = "a";
    grid.append(tile);
    function apart(distance: number) {
      return {
        touches: fingers([
          [0, 0],
          [distance, 0],
        ]),
      };
    }
    send(tile, { type: "touchstart", fields: { touches: fingers([[0, 0]]) } });
    send(tile, { type: "touchstart", fields: apart(100) });
    send(tile, { type: "touchmove", fields: apart(50) });
    tile.remove();
    send(tile, { type: "touchmove", fields: apart(100) });
    expect(fake.asks.map((ask) => ask.step)).toEqual(["smaller", "bigger"]);

    send(tile, { type: "touchend", fields: { touches: [] } });
    send(tile, { type: "touchmove", fields: apart(300) });
    expect(fake.asks).toHaveLength(2);
  });

  it("touch: a touchend leaving fewer than two fingers ends the pinch", () => {
    touch({
      type: "touchstart",
      points: [
        [100, 100],
        [200, 100],
      ],
    });
    touch({ type: "touchend", points: [[100, 100]] });

    expect(
      touch({
        type: "touchmove",
        points: [
          [100, 100],
          [300, 100],
        ],
      }),
    ).toBe(true);
    expect(fake.asks).toEqual([]);
  });

  it("wheel: without ctrlKey the page scrolls and nothing is counted", () => {
    expect(wheel(-100, 0, false)).toBe(true);
    expect(fake.asks).toEqual([]);
  });

  it("wheel: ctrl+scroll is always prevented; a sum of WHEEL_STEP_PX steps once, and a false keeps the sum", () => {
    expect(wheel(-15, 1000)).toBe(false);
    expect(wheel(-15, 1010)).toBe(false);
    expect(wheel(-15, 1020)).toBe(false);
    // -45 is past WHEEL_STEP_PX (40), and "true" sets the sum to 0.
    expect(fake.asks).toEqual([{ grid, step: "bigger", at: { x: 7, y: 8 } }]);

    // -15 then -30: no step yet. -45 asks, the grid says no, so the sum stays -45.
    fake.answers.push(false);
    wheel(-15, 1030);
    wheel(-15, 1040);
    expect(fake.asks).toHaveLength(1);
    expect(wheel(-15, 1050)).toBe(false);
    expect(fake.asks).toHaveLength(2);
    // The same ask comes again with the next event: -60 is still bigger, and this time it is taken.
    expect(wheel(-15, 1060)).toBe(false);
    expect(fake.asks).toHaveLength(3);
    expect(lastAsk()).toEqual({ grid, step: "bigger", at: { x: 7, y: 8 } });
  });

  it("wheel: a rest longer than WHEEL_REST_MS, or a turn of the scroll, starts the sum from 0", () => {
    expect(WHEEL_STEP_PX).toBe(40);
    wheel(-15, 0);
    // Exactly WHEEL_REST_MS is not a rest: the sum is -30.
    wheel(-15, WHEEL_REST_MS);
    // Past the rest, the sum starts from 0 again: -15, not -45.
    wheel(-15, WHEEL_REST_MS + 300);
    wheel(-15, WHEEL_REST_MS + 310);
    expect(fake.asks).toEqual([]);

    // The other way: +15 starts from 0, so 15, 30, then 45 is smaller.
    wheel(15, WHEEL_REST_MS + 320);
    wheel(15, WHEEL_REST_MS + 330);
    expect(fake.asks).toEqual([]);
    wheel(15, WHEEL_REST_MS + 340);
    expect(fake.asks).toEqual([{ grid, step: "smaller", at: { x: 7, y: 8 } }]);
  });

  it("Safari gesture: always prevented, and a trackpad pinch steps from base scale 1", () => {
    expect(gesture({ type: "gesturestart", scale: 1 })).toBe(false);

    // Scale 1.3 against base 1 is bigger; taken, so 1.3 is the base.
    expect(gesture({ type: "gesturechange", scale: 1.3 })).toBe(false);
    expect(fake.asks).toEqual([{ grid, step: "bigger", at: { x: 50, y: 60 } }]);

    // 0.9 against base 1.3 is 0.69: smaller, and not taken, so the base stays 1.3.
    fake.answers.push(false);
    expect(gesture({ type: "gesturechange", scale: 0.9 })).toBe(false);
    expect(gesture({ type: "gesturechange", scale: 0.9 })).toBe(false);
    expect(fake.asks).toHaveLength(3);
    expect(lastAsk()).toEqual({ grid, step: "smaller", at: { x: 50, y: 60 } });
  });

  it("Safari gesture: with fingers on the screen it is prevented and nothing more", () => {
    touch({
      type: "touchstart",
      points: [
        [100, 100],
        [200, 100],
      ],
    });
    expect(gesture({ type: "gesturestart", scale: 1 })).toBe(false);
    expect(gesture({ type: "gesturechange", scale: 2 })).toBe(false);
    expect(fake.asks).toEqual([]);
  });

  it("Safari gesture: one finger of a pinch still down is not a trackpad", () => {
    touch({
      type: "touchstart",
      points: [
        [100, 100],
        [200, 100],
      ],
    });
    touch({ type: "touchend", points: [[100, 100]] });
    expect(gesture({ type: "gesturechange", scale: 2 })).toBe(false);
    expect(fake.asks).toEqual([]);

    touch({ type: "touchend", points: [] });
    gesture({ type: "gesturestart", scale: 1 });
    gesture({ type: "gesturechange", scale: 2 });
    expect(fake.asks.map((ask) => ask.step)).toEqual(["bigger"]);
  });

  it("page zoomed in: nothing for touch, wheel or gesture, and nothing is prevented", () => {
    Object.defineProperty(window, "visualViewport", { value: { scale: 2 }, configurable: true });

    expect(wheel(-100, 0)).toBe(true);
    expect(
      touch({
        type: "touchstart",
        points: [
          [100, 100],
          [200, 100],
        ],
      }),
    ).toBe(true);
    expect(
      touch({
        type: "touchmove",
        points: [
          [100, 100],
          [300, 100],
        ],
      }),
    ).toBe(true);
    expect(gesture({ type: "gesturestart", scale: 1 })).toBe(true);
    expect(gesture({ type: "gesturechange", scale: 2 })).toBe(true);
    expect(fake.asks).toEqual([]);

    Object.defineProperty(window, "visualViewport", { value: { scale: 1 }, configurable: true });
  });

  it("abort: a pinch that was running stops, and nothing is heard or prevented after it", () => {
    expect(
      touch({
        type: "touchstart",
        points: [
          [100, 100],
          [200, 100],
        ],
      }),
    ).toBe(false);
    controller.abort();

    expect(
      touch({
        type: "touchmove",
        points: [
          [100, 100],
          [300, 100],
        ],
      }),
    ).toBe(true);
    expect(
      touch({
        type: "touchstart",
        points: [
          [100, 100],
          [200, 100],
        ],
      }),
    ).toBe(true);
    expect(wheel(-100, 0)).toBe(true);
    expect(gesture({ type: "gesturestart", scale: 1 })).toBe(true);
    expect(gesture({ type: "gesturechange", scale: 2 })).toBe(true);
    expect(fake.asks).toEqual([]);
  });
});

describe("gridPinch", () => {
  let host: HTMLElement;

  beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
  });

  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("listens while rendered, and is silent after render(null, host)", () => {
    const fake = fakeStepGrid();
    render(html`<div ${gridPinch(fake.stepGrid)}></div>`, host);
    const grid = host.firstElementChild;
    if (!(grid instanceof HTMLElement)) throw new Error("the grid was not rendered");

    const ctrlScroll = { ctrlKey: true, deltaY: -100, deltaMode: 0, clientX: 3, clientY: 4 };
    expect(send(grid, { type: "wheel", fields: { ...ctrlScroll, timeStamp: 0 } })).toBe(false);
    expect(fake.asks).toEqual([{ grid, step: "bigger", at: { x: 3, y: 4 } }]);

    render(null, host);
    expect(send(grid, { type: "wheel", fields: { ...ctrlScroll, timeStamp: 1000 } })).toBe(true);
    expect(fake.asks).toHaveLength(1);
  });
});

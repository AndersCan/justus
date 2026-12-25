import { beforeEach, describe, expect, test } from "vite-plus/test";
import { HOLD_MS, holdSlide } from "./hold-slide";

const LENGTH = 250;

function makeSlide() {
  let clock = 0;
  let timers: { at: number; run: () => void }[] = [];
  const shown = new Map<string, string>();
  const dataset: DOMStringMap = {};
  const ends = { times: 0 };
  const slide = holdSlide({
    track: () => ({
      dataset,
      style: {
        setProperty: (name: string, value: string | null) => void shown.set(name, value ?? ""),
        removeProperty: (name: string) => {
          shown.delete(name);
          return "";
        },
      },
    }),
    length: () => LENGTH,
    reachedEnd: () => {
      ends.times += 1;
    },
    after: (ms, run) => void timers.push({ at: clock + ms, run }),
  });
  function wait(ms: number) {
    clock += ms;
    const due = timers.filter((timer) => timer.at <= clock);
    timers = timers.filter((timer) => timer.at > clock);
    for (const timer of due) timer.run();
  }
  return { slide, wait, shown, dataset, ends };
}

const finger = { pointerId: 1, isPrimary: true, button: 0, clientX: 30, clientY: 400 };
const at = (x: number, y = 400) => ({ ...finger, clientX: x, clientY: y });

describe("hold, then slide", () => {
  let made: ReturnType<typeof makeSlide>;
  beforeEach(() => {
    made = makeSlide();
  });

  test("held, then slid to the end", () => {
    made.slide.handlePressed(finger);
    expect(made.dataset.holdSlide).toBe("holding");
    made.wait(HOLD_MS);
    expect(made.dataset.holdSlide).toBe("sliding");
    made.slide.moved(at(130));
    expect(made.shown.get("--slide")).toBe("100px");
    made.slide.moved(at(30 + LENGTH));
    expect(made.ends.times).toBe(1);
    made.slide.moved(at(30 + LENGTH + 20));
    expect(made.ends.times).toBe(1);
  });

  test("a swipe that does not hold first moves nothing", () => {
    made.slide.handlePressed(finger);
    made.slide.moved(at(80));
    made.wait(HOLD_MS);
    made.slide.moved(at(30 + LENGTH));
    expect(made.ends.times).toBe(0);
    expect(made.dataset.holdSlide).toBeUndefined();
  });

  test("a palm that rests for a minute ends nothing", () => {
    made.slide.handlePressed(finger);
    made.wait(60_000);
    made.slide.moved(at(38, 405));
    made.slide.lifted(at(38, 405));
    expect(made.ends.times).toBe(0);
  });

  test("letting go early puts the handle back", () => {
    made.slide.handlePressed(finger);
    made.wait(HOLD_MS);
    made.slide.moved(at(200));
    made.slide.lifted(at(200));
    expect(made.shown.size).toBe(0);
    made.slide.moved(at(30 + LENGTH));
    expect(made.ends.times).toBe(0);
  });

  test("a second finger anywhere puts the handle back", () => {
    made.slide.handlePressed(finger);
    made.wait(HOLD_MS);
    made.slide.moved(at(200));
    made.slide.pagePressed({ ...finger, pointerId: 2, isPrimary: false });
    made.slide.moved(at(30 + LENGTH));
    expect(made.ends.times).toBe(0);
  });

  test("a finger that comes down after another one counts for nothing", () => {
    made.slide.handlePressed({ ...finger, pointerId: 2, isPrimary: false });
    made.wait(HOLD_MS);
    made.slide.moved({ ...at(30 + LENGTH), pointerId: 2 });
    expect(made.ends.times).toBe(0);
  });

  test("a finger that wanders off the track puts the handle back", () => {
    made.slide.handlePressed(finger);
    made.wait(HOLD_MS);
    made.slide.moved(at(150, 600));
    made.slide.moved(at(30 + LENGTH));
    expect(made.ends.times).toBe(0);
  });
});

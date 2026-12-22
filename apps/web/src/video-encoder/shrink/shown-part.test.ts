import { expect, test } from "vite-plus/test";
import { isHidden } from "./picture-steps";
import { shownFrames } from "./sound-steps";

test("a long frame that is on screen when the shown part starts is kept", () => {
  expect(isHidden({ timestamp: -3, duration: 5 }, 0)).toBe(false);
});

test("a frame that ends where the shown part starts is hidden", () => {
  expect(isHidden({ timestamp: -0.033, duration: 0.0331 }, 0)).toBe(true);
});

test("a frame of unknown length at the start is kept", () => {
  expect(isHidden({ timestamp: 0, duration: 0 }, 0)).toBe(false);
});

test("sound is cut at both ends of the shown part", () => {
  const sound = { timestamp: 1, sampleRate: 1000, numberOfFrames: 100 };
  expect(shownFrames(sound, { start: 1.02, end: 1.05 })).toEqual({ first: 20, end: 50 });
  expect(shownFrames(sound, { start: 0, end: Infinity })).toEqual({ first: 0, end: 100 });
  expect(shownFrames(sound, { start: 2, end: 3 })).toEqual({ first: 100, end: 100 });
});

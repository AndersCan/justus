import { describe, expect, test } from "vite-plus/test";
import {
  dragKind,
  glideEasing,
  goesOn,
  pullBehind,
  resisted,
  resistedPace,
  speedOf,
} from "./swipe";

describe("what a drag does", () => {
  test.each([
    ["a finger that hardly moved may still tap", { x: 6, y: -9 }, undefined],
    ["more across than along goes to a neighbour", { x: -12, y: 11 }, "sideways"],
    ["down closes", { x: 5, y: 12 }, "down"],
    ["up does nothing", { x: 5, y: -12 }, "none"],
  ])("%s", (_name, move, kind) => {
    expect(dragKind(move)).toBe(kind);
  });
});

describe("a pull with nothing to go to", () => {
  test("follows less and less, never as far as the size, to either side", () => {
    const [near, far, back] = [100, 10_000, -100].map((distance) => resisted(distance, 390));
    expect({ near: Math.round(near), isShort: far < 390, back: Math.round(back) }).toEqual({
      near: 48,
      isShort: true,
      back: -48,
    });
  });

  test("is found back from how far the picture followed", () => {
    const pulls = [120, -40, 0].map((distance) => pullBehind(resisted(distance, 390), 390));
    expect(pulls.map(Math.round)).toEqual([120, -40, 0]);
  });

  test.each([20, -20, 300])(
    "moves at its own part of the finger's speed, %d px out",
    (distance) => {
      const step = 0.01;
      const moved = resisted(distance + step, 390) - resisted(distance, 390);
      expect(resistedPace(distance, 390)).toBeCloseTo(moved / step, 3);
    },
  );

  test("stays put without a size", () => {
    expect([resisted(100, 0), resistedPace(100, 0), pullBehind(0, 0)]).toEqual([0, 0, 0]);
  });
});

describe("the speed at the release", () => {
  test("counts the last tenth of a second only", () => {
    const samples = [
      { x: 300, y: 0, at: 0 },
      { x: 200, y: 0, at: 500 },
      { x: 150, y: 10, at: 550 },
    ];
    expect(speedOf(samples)).toEqual({ x: -1, y: 0.2 });
  });

  test("is none after the finger rested", () => {
    const samples = [
      { x: 300, y: 0, at: 0 },
      { x: 200, y: 0, at: 50 },
      { x: 200, y: 0, at: 400 },
    ];
    expect(speedOf(samples)).toEqual({ x: 0, y: 0 });
  });

  test("is none without samples", () => {
    expect(speedOf([])).toEqual({ x: 0, y: 0 });
  });
});

describe("letting go", () => {
  test.each([
    ["past the limit goes on", { travel: -140, speed: 0 }, true],
    ["short of it springs back", { travel: -120, speed: 0 }, false],
    ["a flick goes on early", { travel: -40, speed: -0.5 }, true],
    ["a very short flick springs back", { travel: -20, speed: -0.5 }, false],
    ["a flick back springs back, even past the limit", { travel: -200, speed: 0.5 }, false],
    ["no travel springs back", { travel: 0, speed: 1 }, false],
  ])("%s", (_name, release, isOn) => {
    expect(goesOn({ ...release, limit: 130 })).toBe(isOn);
  });
});

describe("the glide after letting go", () => {
  test.each([
    ["starts at the finger's speed", { distance: 300, speed: 2, duration: 300 }, 2],
    ["starts faster for a harder flick", { distance: 100, speed: 2, duration: 300 }, 6],
    ["does not crawl after a slow finger", { distance: 300, speed: 0.1, duration: 300 }, 1.5],
    ["nor after one that moved back", { distance: 300, speed: -2, duration: 300 }, 1.5],
    ["has a curve with nowhere to go", { distance: 0, speed: 2, duration: 300 }, 1.5],
    ["has a curve without motion", { distance: 300, speed: 2, duration: 0 }, 1.5],
  ])("%s", (_name, glide, slope) => {
    const [leave, rise, land, end] = glideEasing(glide)
      .match(/[\d.]+/g)!
      .map(Number);
    expect(rise / leave).toBeCloseTo(slope, 1);
    expect(Math.max(leave, rise, land, end)).toBeLessThanOrEqual(1);
  });
});

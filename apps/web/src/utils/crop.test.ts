import { describe, it, expect } from "vite-plus/test";
import {
  MAX_ZOOM,
  MIN_CUT_PX,
  clampCrop,
  cutOf,
  moveCrop,
  pinchCrop,
  startCrop,
  zoomCrop,
  type Crop,
  type Point,
  type PhotoSize,
} from "./crop";

const EPSILON = 1e-9;

function settle(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

function settledCut(crop: Crop, photo: PhotoSize, frame: number) {
  const cut = cutOf({ crop, photo, frame });
  return { x: settle(cut.x), y: settle(cut.y), size: settle(cut.size) };
}

function photoPointUnder(crop: Crop, photo: PhotoSize, frame: number, around: Point): Point {
  const scale = (frame / Math.min(photo.width, photo.height)) * crop.zoom;
  return {
    x: photo.width / 2 + (around.x - crop.x) / scale,
    y: photo.height / 2 + (around.y - crop.y) / scale,
  };
}

function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

describe("startCrop", () => {
  it("starts at zoom 1, centred", () => {
    expect(startCrop()).toEqual({ zoom: 1, x: 0, y: 0 });
  });
});

describe("cutOf at zoom 1", () => {
  it("takes the centre square of a portrait photo", () => {
    const cut = cutOf({ crop: startCrop(), photo: { width: 300, height: 600 }, frame: 200 });
    expect(cut).toEqual({ x: 0, y: 150, size: 300 });
  });

  it("takes the centre square of a landscape photo", () => {
    const cut = cutOf({ crop: startCrop(), photo: { width: 800, height: 400 }, frame: 200 });
    expect(cut).toEqual({ x: 200, y: 0, size: 400 });
  });

  it("takes the whole of a square photo", () => {
    const cut = cutOf({ crop: startCrop(), photo: { width: 500, height: 500 }, frame: 250 });
    expect(cut).toEqual({ x: 0, y: 0, size: 500 });
  });

  it("is the centre crop of the short side", () => {
    const cut = cutOf({ crop: startCrop(), photo: { width: 400, height: 300 }, frame: 200 });
    expect(cut).toEqual({ x: 50, y: 0, size: 300 });
  });
});

describe("zoom limits by photo size", () => {
  it("caps a tiny photo at zoom 1, since its cut is already under 128 px", () => {
    const photo = { width: 100, height: 80 };
    const crop = clampCrop({ crop: { zoom: 5, x: 0, y: 0 }, photo, frame: 200 });
    expect(crop.zoom).toBe(1);
    expect(cutOf({ crop, photo, frame: 200 })).toEqual({ x: 10, y: 0, size: 80 });
  });

  it("lowers the cap so the cut stays at 128 px", () => {
    const photo = { width: 300, height: 300 };
    const crop = clampCrop({ crop: { zoom: 3, x: 0, y: 0 }, photo, frame: 200 });
    expect(crop.zoom).toBe(300 / MIN_CUT_PX);
    expect(cutOf({ crop, photo, frame: 200 }).size).toBe(MIN_CUT_PX);
  });

  it("caps a very large photo at MAX_ZOOM", () => {
    const photo = { width: 10000, height: 6000 };
    const crop = clampCrop({ crop: { zoom: 10, x: 0, y: 0 }, photo, frame: 300 });
    expect(crop.zoom).toBe(MAX_ZOOM);
    expect(cutOf({ crop, photo, frame: 300 })).toEqual({ x: 4250, y: 2250, size: 1500 });
  });

  it("never lets zoom fall below 1, even for a non-finite value", () => {
    const photo = { width: 400, height: 300 };
    expect(clampCrop({ crop: { zoom: 0.2, x: 0, y: 0 }, photo, frame: 200 }).zoom).toBe(1);
    expect(clampCrop({ crop: { zoom: Number.NaN, x: 0, y: 0 }, photo, frame: 200 }).zoom).toBe(1);
  });
});

describe("clamping at each edge", () => {
  // 400x300 photo, frame 200, zoom 2: photo is 533.33 x 400 CSS px.
  const photo = { width: 400, height: 300 };
  const frame = 200;
  const zoomTwo: Crop = { zoom: 2, x: 0, y: 0 };
  const limitX = (400 * (200 / 300) * 2 - 200) / 2;
  const limitY = (300 * (200 / 300) * 2 - 200) / 2;

  it("stops the photo at the right edge", () => {
    const crop = moveCrop({ crop: zoomTwo, by: { x: 1e4, y: 0 }, photo, frame });
    expect(settle(crop.x)).toBe(settle(limitX));
    expect(crop.y).toBe(0);
  });

  it("stops the photo at the left edge", () => {
    const crop = moveCrop({ crop: zoomTwo, by: { x: -1e4, y: 0 }, photo, frame });
    expect(settle(crop.x)).toBe(-settle(limitX));
  });

  it("stops the photo at the bottom edge", () => {
    const crop = moveCrop({ crop: zoomTwo, by: { x: 0, y: 1e4 }, photo, frame });
    expect(settle(crop.y)).toBe(settle(limitY));
    expect(crop.x).toBe(0);
  });

  it("stops the photo at the top edge", () => {
    const crop = moveCrop({ crop: zoomTwo, by: { x: 0, y: -1e4 }, photo, frame });
    expect(settle(crop.y)).toBe(-settle(limitY));
  });

  it("makes the cut touch the photo edge at each limit", () => {
    const right = moveCrop({ crop: zoomTwo, by: { x: 1e4, y: 0 }, photo, frame });
    const left = moveCrop({ crop: zoomTwo, by: { x: -1e4, y: 0 }, photo, frame });
    expect(settledCut(right, photo, frame).x).toBe(0);
    expect(settledCut(left, photo, frame).x).toBe(250);
  });

  it("does not move a photo at zoom 1 along the axis it exactly fills", () => {
    const crop = moveCrop({ crop: startCrop(), by: { x: 0, y: 500 }, photo, frame });
    expect(crop.y).toBe(0);
  });
});

describe("moveCrop", () => {
  it("adds the offset when it stays inside the limits", () => {
    const crop = moveCrop({
      crop: { zoom: 2, x: 0, y: 0 },
      by: { x: 10, y: -20 },
      photo: { width: 400, height: 300 },
      frame: 200,
    });
    expect(crop).toEqual({ zoom: 2, x: 10, y: -20 });
  });
});

describe("zoomCrop", () => {
  const photo = { width: 1200, height: 900 };
  const frame = 200;

  it("keeps the photo point under the anchor in place", () => {
    const start: Crop = { zoom: 2, x: 20, y: 10 };
    const around = { x: 40, y: -30 };
    const zoomed = zoomCrop({ crop: start, to: 3, around, photo, frame });
    expect(zoomed.zoom).toBe(3);
    const before = photoPointUnder(start, photo, frame, around);
    const after = photoPointUnder(zoomed, photo, frame, around);
    expect({ x: settle(after.x), y: settle(after.y) }).toEqual({
      x: settle(before.x),
      y: settle(before.y),
    });
  });

  it("keeps the anchor point when zoom is at its centre", () => {
    const zoomed = zoomCrop({
      crop: { zoom: 1, x: 0, y: 0 },
      to: 2,
      around: { x: 0, y: 0 },
      photo,
      frame,
    });
    expect(zoomed.x).toBe(0);
    expect(zoomed.y).toBe(0);
  });

  it("clamps the zoom to 1 when zooming out below it", () => {
    const zoomed = zoomCrop({
      crop: { zoom: 2, x: 0, y: 0 },
      to: 0.5,
      around: { x: 0, y: 0 },
      photo,
      frame,
    });
    expect(zoomed.zoom).toBe(1);
  });

  it("clamps the zoom to the photo's cap", () => {
    const zoomed = zoomCrop({
      crop: { zoom: 1, x: 0, y: 0 },
      to: 50,
      around: { x: 0, y: 0 },
      photo,
      frame,
    });
    expect(zoomed.zoom).toBe(MAX_ZOOM);
  });
});

describe("pinchCrop", () => {
  const photo = { width: 400, height: 300 };
  const frame = 200;

  it("stays finite when both fingers start on the same point", () => {
    const start: Crop = { zoom: 2, x: 0, y: 0 };
    const result = pinchCrop({
      start,
      from: [
        { x: 100, y: 100 },
        { x: 100, y: 100 },
      ],
      now: [
        { x: 110, y: 100 },
        { x: 110, y: 100 },
      ],
      photo,
      frame,
    });
    expect(result).toEqual({ zoom: 2, x: 10, y: 0 });
    expect(Number.isFinite(result.zoom) && Number.isFinite(result.x)).toBe(true);
  });

  it("does nothing when both fingers stay on one point", () => {
    const result = pinchCrop({
      start: { zoom: 2, x: 0, y: 0 },
      from: [
        { x: 5, y: 5 },
        { x: 5, y: 5 },
      ],
      now: [
        { x: 5, y: 5 },
        { x: 5, y: 5 },
      ],
      photo,
      frame,
    });
    expect(result).toEqual({ zoom: 2, x: 0, y: 0 });
  });

  it("keeps the same spot of the photo between the fingers while they spread and move", () => {
    const large = { width: 1200, height: 900 };
    const start: Crop = { zoom: 1.5, x: 10, y: -5 };
    const from: [Point, Point] = [
      { x: 10, y: 20 },
      { x: 50, y: 20 },
    ];
    const now: [Point, Point] = [
      { x: 5, y: 25 },
      { x: 65, y: 25 },
    ];
    const result = pinchCrop({ start, from, now, photo: large, frame });
    const before = photoPointUnder(start, large, frame, { x: 30, y: 20 });
    const after = photoPointUnder(result, large, frame, { x: 35, y: 25 });
    expect(result.zoom).toBeCloseTo(2.25);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });

  it("stops at the edge of the photo when the fingers pinch in", () => {
    const result = pinchCrop({
      start: { zoom: 2, x: 20, y: 10 },
      from: [
        { x: -50, y: 0 },
        { x: 50, y: 0 },
      ],
      now: [
        { x: -10, y: 0 },
        { x: 10, y: 0 },
      ],
      photo: { width: 1200, height: 900 },
      frame,
    });
    expect(result).toEqual({ zoom: 1, x: 10, y: 0 });
  });
});

describe("cutOf over random moves", () => {
  it("always lies inside the photo", () => {
    const random = seededRandom(20261225);
    const between = (low: number, high: number) => low + random() * (high - low);
    for (let photoIndex = 0; photoIndex < 300; photoIndex++) {
      const photo = {
        width: Math.floor(between(1, 6000)),
        height: Math.floor(between(1, 6000)),
      };
      const frame = between(50, 800);
      const shortSide = Math.min(photo.width, photo.height);
      const maxZoom = Math.max(1, Math.min(MAX_ZOOM, shortSide / MIN_CUT_PX));
      let crop = startCrop();
      for (let step = 0; step < 10; step++) {
        const choice = random();
        if (choice < 0.4) {
          crop = moveCrop({
            crop,
            by: { x: between(-2000, 2000), y: between(-2000, 2000) },
            photo,
            frame,
          });
        } else if (choice < 0.7) {
          crop = zoomCrop({
            crop,
            to: between(0.5, 6),
            around: { x: between(-frame, frame), y: between(-frame, frame) },
            photo,
            frame,
          });
        } else {
          const pivot = { x: between(-frame, frame), y: between(-frame, frame) };
          const spread = between(1, 300);
          crop = pinchCrop({
            start: crop,
            from: [pivot, { x: pivot.x + 40, y: pivot.y }],
            now: [
              { x: pivot.x - spread / 2, y: pivot.y },
              { x: pivot.x + spread / 2, y: pivot.y + between(-20, 20) },
            ],
            photo,
            frame,
          });
        }
        expect(crop.zoom).toBeGreaterThanOrEqual(1 - EPSILON);
        expect(crop.zoom).toBeLessThanOrEqual(maxZoom + EPSILON);
        const cut = cutOf({ crop, photo, frame });
        expect(cut.x).toBeGreaterThanOrEqual(-EPSILON);
        expect(cut.y).toBeGreaterThanOrEqual(-EPSILON);
        expect(cut.x + cut.size).toBeLessThanOrEqual(photo.width + EPSILON);
        expect(cut.y + cut.size).toBeLessThanOrEqual(photo.height + EPSILON);
      }
    }
  });
});

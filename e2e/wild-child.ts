import type { CDPSession, Page } from "@playwright/test";

interface Spot {
  x: number;
  y: number;
}

interface Area {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface WildOptions {
  /** The same seed taps the same places. */
  seed: number;
  touches: number;
  /** Where the fingers land; the whole screen by default. */
  within?: Area;
}

/** Same numbers for the same seed (mulberry32). */
function randomFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d_2b_79_f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** A small child on the screen: taps, swipes, palms that rest and two fingers at once, through the browser's own input. */
export async function touchWildly(page: Page, options: WildOptions) {
  const random = randomFrom(options.seed);
  const screen = page.viewportSize() ?? { width: 390, height: 844 };
  const area = options.within ?? { x: 0, y: 0, ...screen };
  const cdp = await page.context().newCDPSession(page);
  const spot = (place: Area): Spot => ({
    x: Math.round(place.x + random() * (place.width - 1)),
    y: Math.round(place.y + random() * (place.height - 1)),
  });
  for (let touch = 0; touch < options.touches; touch += 1) {
    const kind = random();
    const from = spot(area);
    if (kind < 0.55) await press(cdp, { from, to: from, fingers: 1, restMs: 0 });
    else if (kind < 0.85) {
      const to = spot({ x: 0, y: 0, ...screen });
      await press(cdp, { from, to, fingers: 1, restMs: 0 });
    } else if (kind < 0.95) await press(cdp, { from, to: from, fingers: 2, restMs: 0 });
    else await press(cdp, { from, to: from, fingers: 1, restMs: 900 });
    await page.waitForTimeout(25);
  }
  await cdp.detach();
}

interface Press {
  from: Spot;
  to: Spot;
  fingers: number;
  restMs: number;
}

const STEPS = 6;

async function press(cdp: CDPSession, how: Press) {
  const { from, to, fingers, restMs } = how;
  const points = (part: number) =>
    Array.from({ length: fingers }, (_, id) => ({
      x: from.x + (to.x - from.x) * part + id * 40,
      y: from.y + (to.y - from.y) * part,
      id,
    }));
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: points(0) });
  if (restMs > 0) await new Promise((resolve) => setTimeout(resolve, restMs));
  const isMoving = from.x !== to.x || from.y !== to.y;
  for (let step = 1; isMoving && step <= STEPS; step += 1) {
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: points(step / STEPS),
    });
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

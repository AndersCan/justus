import type { CDPSession, Page } from "@playwright/test";

interface Spot {
  x: number;
  y: number;
}

interface Move {
  across?: number;
  down?: number;
  fingers?: number;
}

/** A finger on the screen, moved through the browser's own input, so the page scrolls or pulls as on a phone. */
export class Finger {
  readonly #cdp: CDPSession;
  readonly #from: Spot;

  constructor(cdp: CDPSession, from: Spot) {
    this.#cdp = cdp;
    this.#from = from;
  }

  /** `from` is where it comes down: near the top of the page, unless told otherwise. */
  static async on(page: Page, from: Spot = { x: 200, y: 150 }) {
    return new Finger(await page.context().newCDPSession(page), from);
  }

  #points(move: Move) {
    const { across = 0, down = 0, fingers = 1 } = move;
    return Array.from({ length: fingers }, (_, id) => ({
      x: this.#from.x + across + id * 60,
      y: this.#from.y + down,
      id,
    }));
  }

  async drag(move: Move) {
    await this.#cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: this.#points({ fingers: move.fingers }),
    });
    for (let part = 1; part <= 10; part += 1) {
      await this.#cdp.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: this.#points({
          across: ((move.across ?? 0) * part) / 10,
          down: ((move.down ?? 0) * part) / 10,
          fingers: move.fingers,
        }),
      });
    }
  }

  async letGo() {
    await this.#cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  }
}

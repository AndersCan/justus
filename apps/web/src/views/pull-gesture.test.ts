// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { followPulls, pageMoveFor, REFRESH_AT_PX } from "./pull-gesture";

const SCREEN = 844;

interface Point {
  x: number;
  y: number;
  /** What the finger was put down on; the event's own target when left out. */
  on?: HTMLElement;
}

interface SendOptions {
  type: string;
  points: Point[];
  cancelable?: boolean;
}

/** Sends one touch event; returns false when it was defaultPrevented. happy-dom may lack TouchEvent, and the gesture reads only `touches`. */
function send(target: HTMLElement, options: SendOptions): boolean {
  const { type, points, cancelable = true } = options;
  const event = new Event(type, { cancelable, bubbles: true });
  Object.defineProperty(event, "touches", {
    value: points.map((p) => ({ clientX: p.x, clientY: p.y, target: p.on ?? target })),
  });
  return target.dispatchEvent(event);
}

interface SetScrollOptions {
  /** Whether to dispatch the `scroll` event the browser sends after a real scroll. */
  announce: boolean;
}

/** Sets window.scrollY; with `announce`, dispatches the `scroll` event that follows a real scroll. */
function setScrollY(y: number, options: SetScrollOptions) {
  Object.defineProperty(window, "scrollY", { value: y, configurable: true, writable: true });
  if (options.announce) window.dispatchEvent(new Event("scroll"));
}

describe("pageMoveFor", () => {
  it("is 0 for no finger, a backwards finger, or a zero screen", () => {
    expect(pageMoveFor({ finger: 0, screen: SCREEN })).toBe(0);
    expect(pageMoveFor({ finger: -50, screen: SCREEN })).toBe(0);
    expect(pageMoveFor({ finger: 100, screen: 0 })).toBe(0);
  });

  it("grows with the finger, stays under it, and more slowly each time", () => {
    const fingers = [100, 200, 300, 400, 500, 600, 700];
    const moves = fingers.map((finger) => pageMoveFor({ finger, screen: SCREEN }));
    for (let i = 0; i < moves.length; i++) {
      expect(moves[i]).toBeGreaterThan(0);
      expect(moves[i]).toBeLessThan(fingers[i]);
      if (i > 0) expect(moves[i]).toBeGreaterThan(moves[i - 1]);
    }
    const steps = moves.slice(1).map((move, i) => move - moves[i]);
    for (let i = 1; i < steps.length; i++) expect(steps[i]).toBeLessThan(steps[i - 1]);
  });

  it("reaches the refresh point at 130 px of finger on a 844 px screen, and not at 100", () => {
    expect(pageMoveFor({ finger: 130, screen: SCREEN })).toBeGreaterThanOrEqual(REFRESH_AT_PX);
    expect(pageMoveFor({ finger: 100, screen: SCREEN })).toBeLessThan(REFRESH_AT_PX);
  });
});

describe("followPulls", () => {
  let page: HTMLElement;
  /** The touchmove listeners currently on `page`, as the browser holds them. */
  let attachedMoveListeners: Set<EventListenerOrEventListenerObject>;
  /** The options of the last touchmove listener added to `page`. */
  let moveListenerOptions: AddEventListenerOptions | boolean | undefined;
  const mayPull = vi.fn<(target: EventTarget | null) => boolean>();
  const refresh = vi.fn<() => void>();
  const isRefreshing = vi.fn<() => boolean>();

  beforeEach(() => {
    Object.defineProperty(window, "innerHeight", {
      value: SCREEN,
      configurable: true,
      writable: true,
    });
    setScrollY(0, { announce: false });
    page = document.createElement("div");
    document.body.appendChild(page);
    attachedMoveListeners = new Set();
    moveListenerOptions = undefined;
    mayPull.mockReturnValue(true);
    isRefreshing.mockReturnValue(false);
    refresh.mockClear();
  });

  afterEach(() => {
    document.body.innerHTML = "";
  });

  function follow() {
    trackMoveListeners(page);
    return followPulls(page, { mayPull, isRefreshing, refresh });
  }

  /** Records the touchmove listeners added to and removed from `target`, and passes every call on. */
  function trackMoveListeners(target: HTMLElement) {
    // This page's own set: gestures of earlier tests still hear `scroll` and may add listeners of theirs.
    const moves = attachedMoveListeners;
    const realAdd = target.addEventListener.bind(target);
    const realRemove = target.removeEventListener.bind(target);
    target.addEventListener = (...added: Parameters<typeof realAdd>) => {
      const [type, listener, options] = added;
      if (type === "touchmove") {
        moves.add(listener);
        moveListenerOptions = options;
      }
      realAdd(...added);
    };
    target.removeEventListener = (...removed: Parameters<typeof realRemove>) => {
      const [type, listener] = removed;
      if (type === "touchmove") moves.delete(listener);
      realRemove(...removed);
    };
  }

  function moveListenerAttached(): boolean {
    return attachedMoveListeners.size > 0;
  }

  /** A pull from (100, 100) down to `toY`, in one move; returns whether that move was defaultPrevented. */
  function pullTo(toY: number): boolean {
    send(page, { type: "touchstart", points: [{ x: 100, y: 100 }] });
    return send(page, { type: "touchmove", points: [{ x: 100, y: toY }] });
  }

  it("refreshes once when let go past the point, then holds until released", () => {
    const { release } = follow();
    pullTo(400);
    expect(page.dataset.pull).toBe("pulling");

    send(page, { type: "touchend", points: [] });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(page.dataset.pull).toBe("holding");

    release();
    expect(page.dataset.pull).toBeUndefined();
  });

  it("a short pull never refreshes and clears the pull on release", () => {
    follow();
    pullTo(140);
    expect(page.dataset.pull).toBe("pulling");

    send(page, { type: "touchend", points: [] });
    expect(refresh).not.toHaveBeenCalled();
    expect(page.dataset.pull).toBeUndefined();
  });

  it("prevents the default of every move of a pull", () => {
    follow();
    expect(send(page, { type: "touchstart", points: [{ x: 100, y: 100 }] })).toBe(true);
    expect(send(page, { type: "touchmove", points: [{ x: 100, y: 150 }] })).toBe(false);
    expect(send(page, { type: "touchmove", points: [{ x: 100, y: 300 }] })).toBe(false);
    expect(send(page, { type: "touchmove", points: [{ x: 100, y: 400 }] })).toBe(false);
  });

  it("a first move up is not prevented and the pull never starts, even if the finger later goes down", () => {
    follow();
    send(page, { type: "touchstart", points: [{ x: 100, y: 300 }] });
    expect(send(page, { type: "touchmove", points: [{ x: 100, y: 250 }] })).toBe(true);
    expect(send(page, { type: "touchmove", points: [{ x: 100, y: 500 }] })).toBe(true);
    expect(page.dataset.pull).toBeUndefined();
    send(page, { type: "touchend", points: [] });
    expect(refresh).not.toHaveBeenCalled();
  });

  it("a first move sideways is not prevented and the pull never starts, even if the finger later goes down", () => {
    follow();
    send(page, { type: "touchstart", points: [{ x: 100, y: 300 }] });
    expect(send(page, { type: "touchmove", points: [{ x: 260, y: 300 }] })).toBe(true);
    expect(send(page, { type: "touchmove", points: [{ x: 260, y: 600 }] })).toBe(true);
    expect(page.dataset.pull).toBeUndefined();
    send(page, { type: "touchend", points: [] });
    expect(refresh).not.toHaveBeenCalled();
  });

  it("a first move more across than down is not prevented and the pull never starts", () => {
    follow();
    send(page, { type: "touchstart", points: [{ x: 100, y: 300 }] });
    expect(send(page, { type: "touchmove", points: [{ x: 180, y: 340 }] })).toBe(true);
    expect(send(page, { type: "touchmove", points: [{ x: 180, y: 700 }] })).toBe(true);
    expect(page.dataset.pull).toBeUndefined();
    send(page, { type: "touchend", points: [] });
    expect(refresh).not.toHaveBeenCalled();
  });

  it("a first move that is not cancelable never pulls", () => {
    follow();
    send(page, { type: "touchstart", points: [{ x: 100, y: 100 }] });
    expect(send(page, { type: "touchmove", points: [{ x: 100, y: 400 }], cancelable: false })).toBe(
      true,
    );
    expect(page.dataset.pull).toBeUndefined();
    send(page, { type: "touchend", points: [] });
    expect(refresh).not.toHaveBeenCalled();
  });

  it("mayPull false never pulls", () => {
    mayPull.mockReturnValue(false);
    follow();
    expect(pullTo(400)).toBe(true);
    expect(page.dataset.pull).toBeUndefined();
    send(page, { type: "touchend", points: [] });
    expect(refresh).not.toHaveBeenCalled();
  });

  it("a second finger at the start drops the pull, and lifting refreshes nothing", () => {
    follow();
    pullTo(400);
    expect(page.dataset.pull).toBe("pulling");

    send(page, {
      type: "touchstart",
      points: [
        { x: 100, y: 100 },
        { x: 200, y: 200 },
      ],
    });
    expect(page.dataset.pull).toBeUndefined();
    send(page, { type: "touchend", points: [] });
    expect(refresh).not.toHaveBeenCalled();
  });

  it("a second finger during a move drops the pull, and lifting refreshes nothing", () => {
    follow();
    send(page, { type: "touchstart", points: [{ x: 100, y: 100 }] });
    send(page, { type: "touchmove", points: [{ x: 100, y: 400 }] });
    expect(page.dataset.pull).toBe("pulling");

    send(page, {
      type: "touchmove",
      points: [
        { x: 100, y: 400 },
        { x: 200, y: 200 },
      ],
    });
    expect(page.dataset.pull).toBeUndefined();
    send(page, { type: "touchend", points: [] });
    expect(refresh).not.toHaveBeenCalled();
  });

  it("touchcancel past the point clears the pull and refreshes nothing", () => {
    follow();
    pullTo(400);
    send(page, { type: "touchcancel", points: [] });
    expect(page.dataset.pull).toBeUndefined();
    send(page, { type: "touchend", points: [] });
    expect(refresh).not.toHaveBeenCalled();
  });

  it("pulling back up to the start and letting go refreshes nothing", () => {
    follow();
    send(page, { type: "touchstart", points: [{ x: 100, y: 100 }] });
    send(page, { type: "touchmove", points: [{ x: 100, y: 500 }] });
    send(page, { type: "touchmove", points: [{ x: 100, y: 100 }] });
    expect(page.dataset.pull).toBe("pulling");
    expect(page.style.getPropertyValue("--pull")).toBe("0px");

    send(page, { type: "touchend", points: [] });
    expect(refresh).not.toHaveBeenCalled();
    expect(page.dataset.pull).toBeUndefined();
  });

  it("listens for moves only while the page is at its top, non-passive", () => {
    follow();
    expect(moveListenerAttached()).toBe(true);
    expect(moveListenerOptions).toEqual({ passive: false });

    setScrollY(40, { announce: true });
    expect(moveListenerAttached()).toBe(false);

    setScrollY(0, { announce: true });
    expect(moveListenerAttached()).toBe(true);
  });

  it("does not listen for moves of a touch that mayPull refuses, and listens again once it lifts", () => {
    mayPull.mockReturnValue(false);
    follow();
    send(page, { type: "touchstart", points: [{ x: 100, y: 100 }] });
    expect(moveListenerAttached()).toBe(false);

    send(page, { type: "touchend", points: [] });
    expect(moveListenerAttached()).toBe(true);
  });

  it("stops listening after a first move up, and listens again once the finger lifts", () => {
    follow();
    send(page, { type: "touchstart", points: [{ x: 100, y: 300 }] });
    expect(moveListenerAttached()).toBe(true);

    send(page, { type: "touchmove", points: [{ x: 100, y: 250 }] });
    expect(moveListenerAttached()).toBe(false);

    send(page, { type: "touchend", points: [] });
    expect(moveListenerAttached()).toBe(true);
  });

  it("stops listening after a first move sideways, and listens again once the finger lifts", () => {
    follow();
    send(page, { type: "touchstart", points: [{ x: 100, y: 300 }] });
    send(page, { type: "touchmove", points: [{ x: 260, y: 300 }] });
    expect(moveListenerAttached()).toBe(false);

    send(page, { type: "touchend", points: [] });
    expect(moveListenerAttached()).toBe(true);
  });

  it("does not listen again while a finger is down, even at the top, until it lifts", () => {
    setScrollY(40, { announce: false });
    follow();
    send(page, { type: "touchstart", points: [{ x: 100, y: 100 }] });

    setScrollY(0, { announce: true });
    expect(moveListenerAttached()).toBe(false);

    send(page, { type: "touchend", points: [] });
    expect(moveListenerAttached()).toBe(true);
  });

  it("a touch during the iPhone's own bounce is no pull, and its move is not prevented", () => {
    follow();
    setScrollY(-20, { announce: false });
    send(page, { type: "touchstart", points: [{ x: 100, y: 100 }] });
    expect(moveListenerAttached()).toBe(false);
    expect(send(page, { type: "touchmove", points: [{ x: 100, y: 400 }] })).toBe(true);
    expect(page.dataset.pull).toBeUndefined();
  });

  it("a first move once the iPhone's own bounce has begun is no pull, and is not prevented", () => {
    follow();
    send(page, { type: "touchstart", points: [{ x: 100, y: 100 }] });
    setScrollY(-20, { announce: false });
    expect(send(page, { type: "touchmove", points: [{ x: 100, y: 400 }] })).toBe(true);
    expect(page.dataset.pull).toBeUndefined();

    send(page, { type: "touchend", points: [] });
    expect(refresh).not.toHaveBeenCalled();
  });

  it("the iPhone's own bounce during a pull clears the pull, and lifting refreshes nothing", () => {
    follow();
    send(page, { type: "touchstart", points: [{ x: 100, y: 100 }] });
    send(page, { type: "touchmove", points: [{ x: 100, y: 400 }] });
    expect(page.dataset.pull).toBe("pulling");

    setScrollY(-20, { announce: false });
    expect(send(page, { type: "touchmove", points: [{ x: 100, y: 500 }] })).toBe(true);
    expect(page.dataset.pull).toBeUndefined();

    send(page, { type: "touchend", points: [] });
    expect(refresh).not.toHaveBeenCalled();
    expect(page.dataset.pull).toBeUndefined();
  });

  it("a long pull whose touched element is removed mid-pull still refreshes when the finger lifts on it", () => {
    follow();
    const child = document.createElement("li");
    page.appendChild(child);
    send(child, { type: "touchstart", points: [{ x: 100, y: 100 }] });
    send(child, { type: "touchmove", points: [{ x: 100, y: 400 }] });
    child.remove();

    send(child, { type: "touchend", points: [] });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(page.dataset.pull).toBe("holding");
  });

  it("a short pull whose touched element is removed mid-pull clears the pull when the finger lifts on it", () => {
    follow();
    const child = document.createElement("li");
    page.appendChild(child);
    send(child, { type: "touchstart", points: [{ x: 100, y: 100 }] });
    send(child, { type: "touchmove", points: [{ x: 100, y: 140 }] });
    expect(page.dataset.pull).toBe("pulling");
    child.remove();

    send(child, { type: "touchend", points: [] });
    expect(refresh).not.toHaveBeenCalled();
    expect(page.dataset.pull).toBeUndefined();
  });

  it("a new one-finger touch clears a pull still drawn from an earlier touch", () => {
    follow();
    pullTo(400);
    expect(page.dataset.pull).toBe("pulling");

    send(page, { type: "touchstart", points: [{ x: 100, y: 100 }] });
    expect(page.dataset.pull).toBeUndefined();
  });

  it("listens again when the page's finger lifts while another stays down beside the page", () => {
    follow();
    const tabBar = document.body.appendChild(document.createElement("nav"));
    const beside = { x: 100, y: 800, on: tabBar };
    send(page, { type: "touchstart", points: [{ x: 100, y: 100 }] });
    send(page, { type: "touchmove", points: [{ x: 100, y: 200 }, beside] });
    expect(moveListenerAttached()).toBe(false);

    send(page, { type: "touchend", points: [beside] });
    expect(moveListenerAttached()).toBe(true);
  });

  it("does not listen again while a second finger is still on the page", () => {
    follow();
    const second = { x: 200, y: 200 };
    send(page, { type: "touchstart", points: [{ x: 100, y: 100 }] });
    send(page, { type: "touchstart", points: [{ x: 100, y: 100 }, second] });

    send(page, { type: "touchend", points: [second] });
    expect(moveListenerAttached()).toBe(false);

    send(page, { type: "touchend", points: [] });
    expect(moveListenerAttached()).toBe(true);
  });

  it("a release during a pull, as when the page changes, leaves the rest of the touch to the browser", () => {
    const { release } = follow();
    pullTo(400);
    release();
    expect(page.dataset.pull).toBeUndefined();
    expect(moveListenerAttached()).toBe(false);

    expect(send(page, { type: "touchmove", points: [{ x: 100, y: 500 }] })).toBe(true);
    send(page, { type: "touchend", points: [] });
    expect(refresh).not.toHaveBeenCalled();
    expect(moveListenerAttached()).toBe(true);
  });

  describe("while a refresh holds the page", () => {
    /** A pull that asked for a refresh, let go; the refresh runs until `release`. */
    function hold() {
      const pulls = follow();
      pullTo(400);
      send(page, { type: "touchend", points: [] });
      isRefreshing.mockReturnValue(true);
      return pulls;
    }

    it("a new pull is taken from the iPhone's own bounce, the page stays, and nothing is asked twice", () => {
      hold();
      expect(pullTo(200)).toBe(false);
      expect(send(page, { type: "touchmove", points: [{ x: 100, y: 500 }] })).toBe(false);
      expect(page.dataset.pull).toBe("holding");

      send(page, { type: "touchend", points: [] });
      expect(page.dataset.pull).toBe("holding");
      expect(refresh).toHaveBeenCalledTimes(1);
    });

    it("that finger still starts no bounce, and pulls nothing, once the refresh has ended under it", () => {
      const { release } = hold();
      pullTo(200);
      isRefreshing.mockReturnValue(false);
      release();
      expect(page.dataset.pull).toBeUndefined();
      expect(send(page, { type: "touchmove", points: [{ x: 100, y: 500 }] })).toBe(false);
      expect(page.dataset.pull).toBeUndefined();

      send(page, { type: "touchend", points: [] });
      expect(refresh).toHaveBeenCalledTimes(1);
      expect(pullTo(400)).toBe(false);
      expect(page.dataset.pull).toBe("pulling");
    });

    it("a finger that moves up scrolls the page, which stays held", () => {
      hold();
      send(page, { type: "touchstart", points: [{ x: 100, y: 300 }] });
      expect(send(page, { type: "touchmove", points: [{ x: 100, y: 250 }] })).toBe(true);
      expect(moveListenerAttached()).toBe(false);
      expect(page.dataset.pull).toBe("holding");
    });

    it("a finger in an open sheet is left to the sheet", () => {
      hold();
      mayPull.mockReturnValue(false);
      expect(pullTo(200)).toBe(true);
      expect(moveListenerAttached()).toBe(false);
      expect(page.dataset.pull).toBe("holding");
    });
  });
});

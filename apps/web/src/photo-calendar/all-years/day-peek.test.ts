// @vitest-environment happy-dom
import { render } from "lit-html";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import type { AlbumCover } from "../../cover-photo/cover-photo";
import { cardPlace, dayCard, followPeeks, type PeekedDay } from "./day-peek";

const AUG_12 = "2026-08-12";
const AUG_13 = "2026-08-13";
const AUG_14 = "2026-08-14";

/** The days with a card; AUG_14 has none. */
const days: Record<string, PeekedDay> = {
  [AUG_12]: { cover: undefined, date: "12 August 2026", items: "24 photos" },
  [AUG_13]: { cover: undefined, date: "13 August 2026", items: "3 photos" },
};

interface DayTileOptions {
  day: string;
  left: number;
  top: number;
}

/** A day's tile whose box is 100 px square at `left`, `top`; only the box is read. */
function dayTile(options: DayTileOptions): HTMLElement {
  const { day, left, top } = options;
  const tile = document.createElement("figure");
  tile.dataset.day = day;
  tile.getBoundingClientRect = () => ({ left, top, width: 100, height: 100 }) as DOMRect;
  return tile;
}

interface PointerOptions {
  type: string;
  x: number;
  y: number;
  pointerType?: string;
  pointerId?: number;
  isPrimary?: boolean;
  buttons?: number;
}

/** Sends one pointer event; returns false when it was defaultPrevented. */
function pointer(target: EventTarget, options: PointerOptions): boolean {
  const { type, pointerType = "touch", pointerId = 1, isPrimary = true, buttons = 0 } = options;
  const event = new Event(type, { bubbles: true, cancelable: true });
  const fields = {
    clientX: options.x,
    clientY: options.y,
    pointerType,
    pointerId,
    isPrimary,
    buttons,
  };
  for (const [key, value] of Object.entries(fields)) {
    Object.defineProperty(event, key, { value });
  }
  return target.dispatchEvent(event);
}

/** The card on the page, if one shows. */
function card(): Element | null {
  return document.querySelector("[data-day-card]");
}

const realElementFromPoint = document.elementFromPoint.bind(document);

describe("cardPlace", () => {
  it("centers the card on the finger, at least CARD.edge from either side of the screen", () => {
    expect(cardPlace({ at: { x: 500, y: 300 }, screenWidth: 1000 }).left).toBe(425);
    expect(cardPlace({ at: { x: 10, y: 300 }, screenWidth: 1000 }).left).toBe(6);
    expect(cardPlace({ at: { x: 995, y: 300 }, screenWidth: 1000 }).left).toBe(844);
  });

  it("ends CARD.gap above the finger, or starts CARD.gap below it near the top of the screen", () => {
    expect(cardPlace({ at: { x: 500, y: 300 }, screenWidth: 1000 }).top).toBe(100);
    expect(cardPlace({ at: { x: 500, y: 150 }, screenWidth: 1000 }).top).toBe(194);
  });
});

describe("dayCard", () => {
  function rendered(day: PeekedDay): HTMLElement {
    const host = document.createElement("div");
    render(dayCard(day, { left: 10, top: 20 }), host);
    return host.firstElementChild as HTMLElement;
  }

  it("draws the card with its width, its place, the cover's picture, the date and the items", () => {
    const cover = { photo: {}, pictureUrl: "a.jpg" } as AlbumCover;
    const box = rendered({ cover, date: AUG_12, items: "24 photos" });
    expect(box.hasAttribute("data-day-card")).toBe(true);
    expect(box.getAttribute("aria-hidden")).toBe("true");
    expect(box.style.left).toBe("10px");
    expect(box.style.top).toBe("20px");
    expect(box.style.width).toBe("150px");

    const picture = box.querySelector("img");
    expect(picture?.getAttribute("src")).toBe("a.jpg");
    expect(picture?.getAttribute("alt")).toBe("");
    expect(picture?.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(box.querySelector(".font-semibold")?.textContent).toBe(AUG_12);
    expect(box.querySelector(".text-muted")?.textContent).toBe("24 photos");
  });

  it("without a cover, an empty box of the same look stands in for the picture", () => {
    const box = rendered({ cover: undefined, date: AUG_12, items: "24 photos" });
    expect(box.querySelector("img")).toBeNull();
    expect(box.querySelector(".h-28.w-full.bg-subtle")).not.toBeNull();
  });
});

describe("followPeeks", () => {
  let grid: HTMLElement;
  let strip: HTMLElement;
  let tileA: HTMLElement;
  let controller: AbortController;
  let opened: Array<{ day: string; tile: HTMLElement }>;
  let captured: number[];

  beforeEach(() => {
    document.body.innerHTML = "";
    grid = document.createElement("div");
    strip = document.createElement("div");
    strip.dataset.yearStrip = "";
    tileA = dayTile({ day: AUG_12, left: 0, top: 0 });
    strip.append(
      tileA,
      dayTile({ day: AUG_13, left: 100, top: 0 }),
      dayTile({ day: AUG_14, left: 0, top: 200 }),
    );
    grid.append(strip);
    document.body.append(grid);
    document.elementFromPoint = () => strip;
    captured = [];
    grid.setPointerCapture = (pointerId: number) => {
      captured.push(pointerId);
    };
    opened = [];
    controller = new AbortController();
    followPeeks(grid, {
      dayOf: (day) => days[day],
      openDay: (day, tile) => {
        opened.push({ day, tile });
      },
      signal: controller.signal,
    });
  });

  afterEach(() => {
    controller.abort();
    document.elementFromPoint = realElementFromPoint;
    document.body.innerHTML = "";
  });

  it("a touch that moves sideways peeks: the pointer is captured, the card shows and follows the finger", () => {
    pointer(grid, { type: "pointerdown", x: 50, y: 50 });
    pointer(grid, { type: "pointermove", x: 60, y: 52 });
    expect(captured).toEqual([1]);
    expect(card()?.textContent).toContain("12 August 2026");

    pointer(grid, { type: "pointermove", x: 150, y: 52 });
    expect(card()?.textContent).toContain("13 August 2026");
  });

  it("a touch that moves more up or down scrolls: no card until the finger goes down again", () => {
    pointer(grid, { type: "pointerdown", x: 50, y: 50 });
    pointer(grid, { type: "pointermove", x: 52, y: 90 });
    pointer(grid, { type: "pointermove", x: 150, y: 52 });
    expect(card()).toBeNull();
    expect(captured).toEqual([]);

    pointer(grid, { type: "pointerup", x: 150, y: 52 });
    pointer(grid, { type: "pointerdown", x: 50, y: 50 });
    pointer(grid, { type: "pointermove", x: 60, y: 50 });
    expect(card()).not.toBeNull();
  });

  it("peeking, with no day within FINGER_REACH_PX, shows no card until there is one again", () => {
    pointer(grid, { type: "pointerdown", x: 50, y: 50 });
    pointer(grid, { type: "pointermove", x: 60, y: 52 });
    expect(card()).not.toBeNull();

    // 100 px from the nearest box, past the 60 px reach.
    pointer(grid, { type: "pointermove", x: 300, y: 50 });
    expect(card()).toBeNull();

    pointer(grid, { type: "pointermove", x: 150, y: 52 });
    expect(card()?.textContent).toContain("13 August 2026");
  });

  it("pointerup while the card shows removes it, opens the day once and stops the click", () => {
    let clicked = false;
    tileA.addEventListener("click", () => {
      clicked = true;
    });
    pointer(grid, { type: "pointerdown", x: 50, y: 50 });
    pointer(grid, { type: "pointermove", x: 60, y: 52 });
    pointer(grid, { type: "pointerup", x: 60, y: 52 });

    expect(card()).toBeNull();
    expect(opened.map((open) => open.day)).toEqual([AUG_12]);
    expect(opened[0]?.tile).toBe(tileA);

    const click = new Event("click", { bubbles: true, cancelable: true });
    expect(tileA.dispatchEvent(click)).toBe(false);
    expect(clicked).toBe(false);
  });

  it("pointerup without a card opens nothing and leaves the click alone", () => {
    pointer(grid, { type: "pointerdown", x: 50, y: 50 });
    pointer(grid, { type: "pointerup", x: 50, y: 50 });
    expect(opened).toEqual([]);

    const click = new Event("click", { bubbles: true, cancelable: true });
    expect(tileA.dispatchEvent(click)).toBe(true);
  });

  it("pointercancel removes the card and opens nothing", () => {
    pointer(grid, { type: "pointerdown", x: 50, y: 50 });
    pointer(grid, { type: "pointermove", x: 60, y: 52 });
    pointer(grid, { type: "pointercancel", x: 60, y: 52 });
    expect(card()).toBeNull();

    pointer(grid, { type: "pointerup", x: 60, y: 52 });
    expect(opened).toEqual([]);
  });

  it("a second touch pointer going down removes the card and opens nothing", () => {
    pointer(grid, { type: "pointerdown", x: 50, y: 50 });
    pointer(grid, { type: "pointermove", x: 60, y: 52 });
    expect(card()).not.toBeNull();

    pointer(grid, { type: "pointerdown", x: 300, y: 50, pointerId: 2, isPrimary: false });
    expect(card()).toBeNull();

    pointer(grid, { type: "pointerup", x: 300, y: 50 });
    expect(opened).toEqual([]);
  });

  it("a mouse with no button down shows the card of a day within MOUSE_REACH_PX, else none", () => {
    const mouse = { pointerType: "mouse", pointerId: 9 };
    pointer(grid, { type: "pointermove", x: -3, y: 50, ...mouse });
    expect(card()?.textContent).toContain("12 August 2026");

    pointer(grid, { type: "pointermove", x: -10, y: 50, ...mouse });
    expect(card()).toBeNull();
  });

  it("the mouse leaving the grid removes its card", () => {
    pointer(grid, { type: "pointermove", x: 52, y: 50, pointerType: "mouse", pointerId: 9 });
    expect(card()).not.toBeNull();

    pointer(grid, { type: "pointerleave", x: 52, y: 50, pointerType: "mouse", pointerId: 9 });
    expect(card()).toBeNull();
  });

  it("a scroll removes the card: another day is under the mouse then", () => {
    pointer(grid, { type: "pointermove", x: 52, y: 50, pointerType: "mouse", pointerId: 9 });
    expect(card()).not.toBeNull();

    window.dispatchEvent(new Event("scroll"));
    expect(card()).toBeNull();
  });

  it("a mouse press changes nothing: the card stays and nothing opens", () => {
    const mouse = { pointerType: "mouse", pointerId: 9 };
    pointer(grid, { type: "pointermove", x: 52, y: 50, ...mouse });
    pointer(grid, { type: "pointerdown", x: 52, y: 50, buttons: 1, ...mouse });
    pointer(grid, { type: "pointerup", x: 52, y: 50, ...mouse });
    expect(card()).not.toBeNull();
    expect(opened).toEqual([]);
  });

  it("the card is drawn into one div appended to document.body", () => {
    pointer(grid, { type: "pointerdown", x: 50, y: 50 });
    pointer(grid, { type: "pointermove", x: 60, y: 52 });
    expect(card()?.parentElement?.parentElement).toBe(document.body);
  });

  it("a day that dayOf leaves undefined shows no card", () => {
    pointer(grid, { type: "pointermove", x: 50, y: 250, pointerType: "mouse", pointerId: 9 });
    expect(card()).toBeNull();
  });

  it("abort removes the card and its div, and nothing is heard afterwards", () => {
    pointer(grid, { type: "pointerdown", x: 50, y: 50 });
    pointer(grid, { type: "pointermove", x: 60, y: 52 });
    controller.abort();
    expect(card()).toBeNull();
    expect(document.body.children.length).toBe(1);

    pointer(grid, { type: "pointerup", x: 60, y: 52 });
    pointer(grid, { type: "pointermove", x: 52, y: 50, pointerType: "mouse", pointerId: 9 });
    expect(card()).toBeNull();
    expect(opened).toEqual([]);
  });
});

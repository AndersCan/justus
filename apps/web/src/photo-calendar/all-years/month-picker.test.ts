// @vitest-environment happy-dom
import { render } from "lit-html";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { copy } from "../../copy/copy";
import type { MonthRange } from "../photo-days";
import { afterPress, monthAt, monthPicker, type MonthPickerOptions } from "./month-picker";

interface Mounted {
  container: HTMLDivElement;
  row: HTMLElement;
  picks: (MonthRange | undefined)[];
}

interface ButtonOptions {
  month: number;
}

interface FireOptions {
  type: string;
  pointerId: number;
  clientX: number;
  /** Buttons held; 1, the first, unless given. */
  buttons?: number;
  button?: number;
  isPrimary?: boolean;
}

const ROW_WIDTH = 120;
const ROW_ATTR = "[data-month-picker]";
const BUTTON_ATTR = "button[data-pick-month]";

/** Renders the picker on a 120px row: month `n` spans `n * 10` to `n * 10 + 10`. */
function mount(picked: MonthRange | undefined): Mounted {
  const container = document.createElement("div");
  document.body.append(container);
  const picks: (MonthRange | undefined)[] = [];
  const options: MonthPickerOptions = {
    picked,
    pick: (range) => {
      picks.push(range);
    },
  };
  render(monthPicker(options), container);
  const row = container.querySelector<HTMLElement>(ROW_ATTR);
  if (row === null) throw new Error("no row");
  row.getBoundingClientRect = () => new DOMRect(0, 0, ROW_WIDTH, 10);
  return { container, row, picks };
}

function button(container: HTMLElement, options: ButtonOptions): HTMLButtonElement {
  const selector = `button[data-pick-month="${options.month}"]`;
  const found = container.querySelector<HTMLButtonElement>(selector);
  if (found === null) throw new Error(`no button ${options.month}`);
  return found;
}

function fire(target: HTMLElement, options: FireOptions): void {
  const { pointerId, clientX, buttons = 1, button = 0, isPrimary = true } = options;
  const init = { bubbles: true, pointerId, clientX, buttons, button, isPrimary };
  target.dispatchEvent(new PointerEvent(options.type, init));
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("monthAt", () => {
  const box = { left: 0, width: ROW_WIDTH };

  it("gives the month 0 to 11 under the pointer", () => {
    expect([monthAt(5, box), monthAt(35, box), monthAt(115, box)]).toEqual([0, 3, 11]);
  });

  it("clamps past either end of the row", () => {
    expect([monthAt(-30, box), monthAt(500, box)]).toEqual([0, 11]);
  });
});

describe("afterPress", () => {
  it("clears the picks when the month is picked", () => {
    expect(afterPress(3, { picked: { from: 2, to: 4 } })).toBeUndefined();
  });

  it("picks that month alone when it is not picked", () => {
    expect(afterPress(5, { picked: { from: 2, to: 4 } })).toEqual({ from: 5, to: 5 });
    expect(afterPress(5, { picked: undefined })).toEqual({ from: 5, to: 5 });
  });
});

describe("monthPicker", () => {
  it("renders a labelled group with the row classes", () => {
    const { row } = mount(undefined);
    expect({
      role: row.getAttribute("role"),
      label: row.getAttribute("aria-label"),
      hasGrid: row.className.includes("grid-cols-12"),
      hasTouch: row.className.includes("touch-none"),
    }).toEqual({
      role: "group",
      label: copy("calendar.pick_months"),
      hasGrid: true,
      hasTouch: true,
    });
  });

  it("renders 12 buttons with the long English names", () => {
    const { container } = mount(undefined);
    const labels = Array.from(container.querySelectorAll(BUTTON_ATTR), (el) =>
      el.getAttribute("aria-label"),
    );
    expect(labels).toEqual([
      "January",
      "February",
      "March",
      "April",
      "May",
      "June",
      "July",
      "August",
      "September",
      "October",
      "November",
      "December",
    ]);
  });

  it("marks the picked months with aria-pressed and the accent colour", () => {
    const { container } = mount({ from: 2, to: 3 });
    const picked = button(container, { month: 2 });
    const unpicked = button(container, { month: 4 });
    expect({
      pressed: picked.getAttribute("aria-pressed"),
      accent: picked.className.includes("bg-accent"),
      unpressed: unpicked.getAttribute("aria-pressed"),
      muted: unpicked.className.includes("text-muted"),
    }).toEqual({ pressed: "true", accent: true, unpressed: "false", muted: true });
  });

  it("shows the first letter and the short name, both hidden from screen readers", () => {
    const { container } = mount(undefined);
    const spans = Array.from(button(container, { month: 7 }).querySelectorAll("span"));
    expect(
      spans.map((span) => ({ text: span.textContent, hidden: span.getAttribute("aria-hidden") })),
    ).toEqual([
      { text: "A", hidden: "true" },
      { text: "Aug", hidden: "true" },
    ]);
  });

  it("picks once with afterPress on a click", () => {
    const { container, picks } = mount(undefined);
    button(container, { month: 4 }).click();
    expect(picks).toEqual([{ from: 4, to: 4 }]);
  });

  it("picks the months from the first one to the one under a dragged pointer, once per month", () => {
    const { row, picks } = mount(undefined);
    const captured: number[] = [];
    row.setPointerCapture = (pointerId: number) => {
      captured.push(pointerId);
    };
    fire(row, { type: "pointerdown", pointerId: 1, clientX: 5 });
    fire(row, { type: "pointermove", pointerId: 1, clientX: 15 });
    fire(row, { type: "pointermove", pointerId: 1, clientX: 25 });
    fire(row, { type: "pointermove", pointerId: 1, clientX: 36 });
    fire(row, { type: "pointerup", pointerId: 1, clientX: 36 });
    expect({ captured, picks }).toEqual({
      captured: [1, 1, 1],
      picks: [
        { from: 0, to: 1 },
        { from: 0, to: 2 },
        { from: 0, to: 3 },
      ],
    });
  });

  it("picks the months from the first one when the drag goes left", () => {
    const { row, picks } = mount(undefined);
    fire(row, { type: "pointerdown", pointerId: 1, clientX: 95 });
    fire(row, { type: "pointermove", pointerId: 1, clientX: 55 });
    fire(row, { type: "pointerup", pointerId: 1, clientX: 55 });
    expect(picks).toEqual([{ from: 5, to: 9 }]);
  });

  it("ignores the click that ends a drag, and counts the next one", () => {
    const { row, container, picks } = mount(undefined);
    fire(row, { type: "pointerdown", pointerId: 1, clientX: 5 });
    fire(row, { type: "pointermove", pointerId: 1, clientX: 35 });
    fire(row, { type: "pointerup", pointerId: 1, clientX: 35 });
    button(container, { month: 3 }).click();
    button(container, { month: 3 }).click();
    expect(picks).toEqual([
      { from: 0, to: 3 },
      { from: 3, to: 3 },
    ]);
  });

  it("ends a drag on pointerup and on pointercancel", () => {
    const { row, picks } = mount(undefined);
    fire(row, { type: "pointerdown", pointerId: 1, clientX: 5 });
    fire(row, { type: "pointerup", pointerId: 1, clientX: 5 });
    fire(row, { type: "pointermove", pointerId: 1, clientX: 35 });
    fire(row, { type: "pointerdown", pointerId: 2, clientX: 5 });
    fire(row, { type: "pointercancel", pointerId: 2, clientX: 5 });
    fire(row, { type: "pointermove", pointerId: 2, clientX: 35 });
    expect(picks).toEqual([]);
  });

  it("does nothing on a move with no pointer down", () => {
    const { row, picks } = mount(undefined);
    fire(row, { type: "pointermove", pointerId: 1, clientX: 35 });
    expect(picks).toEqual([]);
  });

  it("ends the drag at a move with no button held: it was let go outside the row", () => {
    const { row, picks } = mount(undefined);
    fire(row, { type: "pointerdown", pointerId: 1, clientX: 5 });
    fire(row, { type: "pointermove", pointerId: 1, clientX: 45, buttons: 0 });
    fire(row, { type: "pointermove", pointerId: 1, clientX: 85 });
    expect(picks).toEqual([]);
  });

  it("starts no drag with another button than the first", () => {
    const { row, picks } = mount(undefined);
    fire(row, { type: "pointerdown", pointerId: 1, clientX: 5, button: 2, buttons: 2 });
    fire(row, { type: "pointermove", pointerId: 1, clientX: 45, buttons: 2 });
    expect(picks).toEqual([]);
  });

  it("starts a new drag with a new first finger when the end of the last one was missed", () => {
    const { row, picks } = mount(undefined);
    fire(row, { type: "pointerdown", pointerId: 1, clientX: 5 });
    fire(row, { type: "pointerdown", pointerId: 2, clientX: 25 });
    fire(row, { type: "pointermove", pointerId: 2, clientX: 45 });
    fire(row, { type: "pointerup", pointerId: 2, clientX: 45 });
    expect(picks).toEqual([{ from: 2, to: 4 }]);
  });

  it("ignores a second pointer that goes down during a drag", () => {
    const { row, picks } = mount(undefined);
    fire(row, { type: "pointerdown", pointerId: 1, clientX: 5 });
    fire(row, { type: "pointerdown", pointerId: 2, clientX: 95, isPrimary: false });
    fire(row, { type: "pointermove", pointerId: 2, clientX: 55 });
    fire(row, { type: "pointermove", pointerId: 1, clientX: 15 });
    fire(row, { type: "pointerup", pointerId: 1, clientX: 15 });
    expect(picks).toEqual([{ from: 0, to: 1 }]);
  });
});

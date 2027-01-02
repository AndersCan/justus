// @vitest-environment happy-dom
import { render } from "lit-html";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { copy } from "../../copy/copy";
import { MONTHS_SHORT } from "../../utils/time";
import type { MonthRange } from "../photo-days";
import { afterPress, monthPicker, type MonthPickerOptions } from "./month-picker";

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
  /** Buttons held; 1, the first, unless given. */
  buttons?: number;
  button?: number;
  isPrimary?: boolean;
}

const ROW_ATTR = "[data-month-picker]";
const BUTTON_ATTR = "button[data-pick-month]";

const realElementFromPoint = document.elementFromPoint.bind(document);

/** Renders the picker; the page layout is not in happy-dom, so the tests say what is under the finger. */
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
  return { container, row, picks };
}

function button(container: HTMLElement, options: ButtonOptions): HTMLButtonElement {
  const selector = `button[data-pick-month="${options.month}"]`;
  const found = container.querySelector<HTMLButtonElement>(selector);
  if (found === null) throw new Error(`no button ${options.month}`);
  return found;
}

/** Makes the element under every point the given one, or nothing, as the browser does under a finger. */
function under(element: Element | undefined): void {
  document.elementFromPoint = () => element ?? null;
}

function fire(target: HTMLElement, options: FireOptions): void {
  const { pointerId, buttons = 1, isPrimary = true } = options;
  const init = { bubbles: true, pointerId, buttons, button: options.button ?? 0, isPrimary };
  target.dispatchEvent(new PointerEvent(options.type, init));
}

afterEach(() => {
  document.elementFromPoint = realElementFromPoint;
  document.body.innerHTML = "";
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
  it("renders a labelled group with two rows of six, and one row of twelve from sm up", () => {
    const { row } = mount(undefined);
    expect({
      role: row.getAttribute("role"),
      label: row.getAttribute("aria-label"),
      phone: row.className.includes("grid-cols-6"),
      wide: row.className.includes("sm:grid-cols-12"),
      hasTouch: row.className.includes("touch-none"),
    }).toEqual({
      role: "group",
      label: copy("calendar.pick_months"),
      phone: true,
      wide: true,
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

  it("shows one short name per button, and no second span", () => {
    const { container } = mount(undefined);
    const texts = Array.from(container.querySelectorAll(BUTTON_ATTR), (el) =>
      el.textContent.trim(),
    );
    expect(texts).toEqual([...MONTHS_SHORT]);
    expect(button(container, { month: 7 }).querySelectorAll("span")).toHaveLength(0);
  });

  it("picks once with afterPress on a click", () => {
    const { container, picks } = mount(undefined);
    button(container, { month: 4 }).click();
    expect(picks).toEqual([{ from: 4, to: 4 }]);
  });

  it("picks the months from the first one to the one under a dragged pointer, once per month", () => {
    const { container, row, picks } = mount(undefined);
    const captured: number[] = [];
    row.setPointerCapture = (pointerId: number) => {
      captured.push(pointerId);
    };
    under(button(container, { month: 0 }));
    fire(row, { type: "pointerdown", pointerId: 1 });
    under(button(container, { month: 1 }));
    fire(row, { type: "pointermove", pointerId: 1 });
    under(button(container, { month: 2 }));
    fire(row, { type: "pointermove", pointerId: 1 });
    under(button(container, { month: 3 }));
    fire(row, { type: "pointermove", pointerId: 1 });
    fire(row, { type: "pointerup", pointerId: 1 });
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
    const { container, row, picks } = mount(undefined);
    under(button(container, { month: 9 }));
    fire(row, { type: "pointerdown", pointerId: 1 });
    under(button(container, { month: 5 }));
    fire(row, { type: "pointermove", pointerId: 1 });
    fire(row, { type: "pointerup", pointerId: 1 });
    expect(picks).toEqual([{ from: 5, to: 9 }]);
  });

  it("ignores the click that ends a drag, and counts the next one", () => {
    const { row, container, picks } = mount(undefined);
    under(button(container, { month: 0 }));
    fire(row, { type: "pointerdown", pointerId: 1 });
    under(button(container, { month: 3 }));
    fire(row, { type: "pointermove", pointerId: 1 });
    fire(row, { type: "pointerup", pointerId: 1 });
    button(container, { month: 3 }).click();
    button(container, { month: 3 }).click();
    expect(picks).toEqual([
      { from: 0, to: 3 },
      { from: 3, to: 3 },
    ]);
  });

  it("ends a drag on pointerup and on pointercancel", () => {
    const { row, container, picks } = mount(undefined);
    under(button(container, { month: 0 }));
    fire(row, { type: "pointerdown", pointerId: 1 });
    fire(row, { type: "pointerup", pointerId: 1 });
    under(button(container, { month: 3 }));
    fire(row, { type: "pointermove", pointerId: 1 });
    fire(row, { type: "pointerdown", pointerId: 2 });
    fire(row, { type: "pointercancel", pointerId: 2 });
    fire(row, { type: "pointermove", pointerId: 2 });
    expect(picks).toEqual([]);
  });

  it("does nothing on a move with no pointer down", () => {
    const { row, container, picks } = mount(undefined);
    under(button(container, { month: 3 }));
    fire(row, { type: "pointermove", pointerId: 1 });
    expect(picks).toEqual([]);
  });

  it("ends the drag at a move with no button held: it was let go outside the row", () => {
    const { row, container, picks } = mount(undefined);
    under(button(container, { month: 0 }));
    fire(row, { type: "pointerdown", pointerId: 1 });
    under(button(container, { month: 4 }));
    fire(row, { type: "pointermove", pointerId: 1, buttons: 0 });
    under(button(container, { month: 8 }));
    fire(row, { type: "pointermove", pointerId: 1 });
    expect(picks).toEqual([]);
  });

  it("starts no drag with another button than the first", () => {
    const { row, container, picks } = mount(undefined);
    under(button(container, { month: 0 }));
    fire(row, { type: "pointerdown", pointerId: 1, button: 2, buttons: 2 });
    under(button(container, { month: 4 }));
    fire(row, { type: "pointermove", pointerId: 1, buttons: 2 });
    expect(picks).toEqual([]);
  });

  it("starts a new drag with a new first finger when the end of the last one was missed", () => {
    const { row, container, picks } = mount(undefined);
    under(button(container, { month: 0 }));
    fire(row, { type: "pointerdown", pointerId: 1 });
    under(button(container, { month: 2 }));
    fire(row, { type: "pointerdown", pointerId: 2 });
    under(button(container, { month: 4 }));
    fire(row, { type: "pointermove", pointerId: 2 });
    fire(row, { type: "pointerup", pointerId: 2 });
    expect(picks).toEqual([{ from: 2, to: 4 }]);
  });

  it("ignores a second pointer that goes down during a drag", () => {
    const { row, container, picks } = mount(undefined);
    under(button(container, { month: 0 }));
    fire(row, { type: "pointerdown", pointerId: 1 });
    under(button(container, { month: 9 }));
    fire(row, { type: "pointerdown", pointerId: 2, isPrimary: false });
    under(button(container, { month: 5 }));
    fire(row, { type: "pointermove", pointerId: 2 });
    under(button(container, { month: 1 }));
    fire(row, { type: "pointermove", pointerId: 1 });
    fire(row, { type: "pointerup", pointerId: 1 });
    expect(picks).toEqual([{ from: 0, to: 1 }]);
  });

  describe("across the two rows of a phone", () => {
    // June is the last month of the first row, August the third of the second: the months are in one list.

    it("picks the range from June to August, across the rows", () => {
      const { row, container, picks } = mount(undefined);
      under(button(container, { month: 5 }));
      fire(row, { type: "pointerdown", pointerId: 1 });
      under(button(container, { month: 7 }));
      fire(row, { type: "pointermove", pointerId: 1 });
      fire(row, { type: "pointerup", pointerId: 1 });
      expect(picks).toEqual([{ from: 5, to: 7 }]);
    });

    it("picks back to June when the drag returns across the rows", () => {
      const { row, container, picks } = mount(undefined);
      under(button(container, { month: 5 }));
      fire(row, { type: "pointerdown", pointerId: 1 });
      under(button(container, { month: 7 }));
      fire(row, { type: "pointermove", pointerId: 1 });
      under(button(container, { month: 5 }));
      fire(row, { type: "pointermove", pointerId: 1 });
      fire(row, { type: "pointerup", pointerId: 1 });
      expect(picks).toEqual([
        { from: 5, to: 7 },
        { from: 5, to: 5 },
      ]);
    });

    it("picks once per month, even when the pointer stays on one month", () => {
      const { row, container, picks } = mount(undefined);
      under(button(container, { month: 5 }));
      fire(row, { type: "pointerdown", pointerId: 1 });
      under(button(container, { month: 7 }));
      fire(row, { type: "pointermove", pointerId: 1 });
      fire(row, { type: "pointermove", pointerId: 1 });
      fire(row, { type: "pointerup", pointerId: 1 });
      expect(picks).toEqual([{ from: 5, to: 7 }]);
    });

    it("keeps the last month over a gap or outside the picker, and picks nothing there", () => {
      const { row, container, picks } = mount(undefined);
      under(button(container, { month: 5 }));
      fire(row, { type: "pointerdown", pointerId: 1 });
      under(undefined);
      fire(row, { type: "pointermove", pointerId: 1 });
      expect(picks).toEqual([]);
      under(button(container, { month: 7 }));
      fire(row, { type: "pointermove", pointerId: 1 });
      fire(row, { type: "pointerup", pointerId: 1 });
      expect(picks).toEqual([{ from: 5, to: 7 }]);
    });

    it("ignores a month button that is not in this picker", () => {
      const { row, container, picks } = mount(undefined);
      const other = document.createElement("button");
      other.dataset.pickMonth = "3";
      container.append(other);
      under(button(container, { month: 5 }));
      fire(row, { type: "pointerdown", pointerId: 1 });
      under(other);
      fire(row, { type: "pointermove", pointerId: 1 });
      fire(row, { type: "pointerup", pointerId: 1 });
      expect(picks).toEqual([]);
    });

    it("starts no drag when the press is on no month of this picker", () => {
      const { row, container, picks } = mount(undefined);
      under(undefined);
      fire(row, { type: "pointerdown", pointerId: 1 });
      under(button(container, { month: 7 }));
      fire(row, { type: "pointermove", pointerId: 1 });
      expect(picks).toEqual([]);
    });
  });
});

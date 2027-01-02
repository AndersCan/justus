import { html, type TemplateResult } from "lit-html";
import { repeat } from "lit-html/directives/repeat.js";
import { copy } from "../../copy/copy";
import { MONTHS_SHORT } from "../../utils/time";
import type { MonthRange } from "../photo-days";

export interface MonthPickerOptions {
  /** The months picked now; undefined when none is. */
  picked: MonthRange | undefined;
  pick: (range: MonthRange | undefined) => void;
}

interface PickedMonths {
  picked: MonthRange | undefined;
}

/** The state of one drag, kept across renders. */
interface DragState {
  pointerId: number | undefined;
  first: number;
  last: number;
  moved: boolean;
  skipClick: boolean;
}

const MONTH_COUNT = 12;
const MONTH_NUMBERS = Array.from({ length: MONTH_COUNT }, (_, index) => index);
const drag: DragState = {
  pointerId: undefined,
  first: 0,
  last: 0,
  moved: false,
  skipClick: false,
};

/** What a press on a month picks: clears the picks when it is picked, else that month alone. */
export function afterPress(
  month: number,
  options: Pick<MonthPickerOptions, "picked">,
): MonthRange | undefined {
  if (isPicked(month, options)) return undefined;
  return { from: month, to: month };
}

/**
 * The 12 month buttons: two rows of six on a phone, one row of twelve from `sm` up. A press picks one, a drag over
 * them picks a range.
 */
export function monthPicker(options: MonthPickerOptions): TemplateResult {
  const moving = moveListener(options);
  const months = repeat(
    MONTH_NUMBERS,
    (month) => month,
    (month) => monthButton(month, options),
  );
  return html`<div
    class="grid touch-none select-none grid-cols-6 sm:grid-cols-12 rounded-lg bg-subtle p-0.5"
    role="group"
    aria-label=${copy("calendar.pick_months")}
    data-month-picker
    @pointerdown=${startDrag}
    @pointermove=${moving}
    @pointerup=${endDrag}
    @pointercancel=${endDrag}
  >
    ${months}
  </div>`;
}

function isPicked(month: number, options: PickedMonths): boolean {
  const range = options.picked;
  return range !== undefined && month >= range.from && month <= range.to;
}

function longName(month: number): string {
  return new Date(2023, month, 1).toLocaleDateString("en", { month: "long" });
}

function monthButton(month: number, options: MonthPickerOptions): TemplateResult {
  const picked = isPicked(month, options);
  const colors = picked ? "bg-accent text-on-fill" : "text-muted hover:text-fg";
  const press = clickListener(month, options);
  return html`<button
    class="ui-focus min-h-11 rounded-md p-0 text-xs font-medium transition ${colors}"
    type="button"
    data-pick-month=${String(month)}
    aria-pressed=${String(picked)}
    aria-label=${longName(month)}
    @click=${press}
  >
    ${MONTHS_SHORT[month] ?? ""}
  </button>`;
}

function clickListener(month: number, options: MonthPickerOptions) {
  return () => {
    if (drag.skipClick) {
      drag.skipClick = false;
      return;
    }
    options.pick(afterPress(month, options));
  };
}

/**
 * The month under the pointer: the month button at the point, when it is in this row. Undefined over a gap, or over a
 * button that is not one of this picker's.
 */
function monthUnder(row: HTMLElement, event: PointerEvent): number | undefined {
  const under = document.elementFromPoint(event.clientX, event.clientY);
  const button = under?.closest("[data-pick-month]");
  if (!(button instanceof HTMLElement) || !row.contains(button)) return undefined;
  const month = Number(button.dataset.pickMonth);
  return Number.isInteger(month) ? month : undefined;
}

function startDrag(event: PointerEvent): void {
  // A new first finger replaces a drag whose end was missed.
  const isBusy = drag.pointerId !== undefined && !event.isPrimary;
  if (isBusy || event.button !== 0) return;
  const row = event.currentTarget;
  if (!(row instanceof HTMLElement)) return;
  const month = monthUnder(row, event);
  // A press on no month of this picker starts no drag.
  if (month === undefined) return;
  drag.pointerId = event.pointerId;
  drag.first = month;
  drag.last = month;
  drag.moved = false;
  drag.skipClick = false;
}

function moveListener(options: MonthPickerOptions) {
  return (event: PointerEvent) => {
    if (drag.pointerId !== event.pointerId) return;
    if (event.buttons === 0) {
      // Let go outside the row.
      endDrag(event);
      return;
    }
    const row = event.currentTarget;
    if (!(row instanceof HTMLElement)) return;
    // Over a gap, or outside the picker, the last month stays.
    const month = monthUnder(row, event);
    if (month === undefined || month === drag.last) return;
    drag.last = month;
    drag.moved = true;
    // Only now: a captured press would click the row, not its month.
    row.setPointerCapture?.(event.pointerId);
    const start = Math.min(drag.first, month);
    const end = Math.max(drag.first, month);
    options.pick({ from: start, to: end });
  };
}

function endDrag(event: PointerEvent): void {
  if (drag.pointerId !== event.pointerId) return;
  if (drag.moved) {
    drag.skipClick = true;
    // A drag may end without a click: then the next one counts.
    setTimeout(endDragCounts, 0);
  }
  drag.pointerId = undefined;
  drag.moved = false;
}

function endDragCounts(): void {
  drag.skipClick = false;
}

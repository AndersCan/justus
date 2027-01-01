import { html } from "lit-html";
import { copy } from "../copy/copy";
import { prefsActor } from "../machines/prefs-machine";
import { arePhotosMoving } from "../photo-grid/move-photos";
import { changeZoom } from "../photo-grid/grid-resize";
import { type CalendarLook, stepBetween } from "../utils/gallery-density";

const CALENDAR_BUTTON = "[data-calendar-button]";

/** The middle of the screen, unless the newest photos are on it: from the top, the calendar opens at its top too. */
function toggleCalendarSpot(grid: HTMLElement) {
  const first = grid.querySelector("[data-photo-tile]");
  const isAtTop = first === null || first.getBoundingClientRect().bottom > 0;
  if (isAtTop) return undefined;
  return { x: window.innerWidth / 2, y: window.innerHeight / 2 };
}

/** Shows the photos on this page as a calendar, or the calendar as photos again, at the size they had. */
export function toggleCalendar(): void {
  const grid = document.querySelector<HTMLElement>("[data-album-photos]");
  if (grid === null || arePhotosMoving()) return;
  const { calendar, density } = prefsActor.snapshot().context;
  const at = toggleCalendarSpot(grid);
  const isOnButton = document.activeElement?.matches(CALENDAR_BUTTON) ?? false;
  const onDrawn = isOnButton ? toggleCalendarFocus : undefined;
  if (calendar !== undefined) changeZoom({ grid, next: density, step: "bigger", at, onDrawn });
  else changeZoom({ grid, next: "month", step: "smaller", at, onDrawn });
}

/** Goes from one calendar to the other. Nothing happens while photos move, or when it shows already. */
export function showCalendar(look: CalendarLook): void {
  const grid = document.querySelector<HTMLElement>("[data-album-photos]");
  const { calendar } = prefsActor.snapshot().context;
  if (grid === null || arePhotosMoving() || calendar === undefined || calendar === look) return;
  const step = stepBetween(calendar, look);
  changeZoom({ grid, next: look, step, at: toggleCalendarSpot(grid) });
}

/** Month, Year or All years, above a calendar. */
export function calendarLooks(shown: CalendarLook) {
  return html`<div
    class="inline-flex gap-0.5 rounded-lg bg-subtle p-0.5"
    role="radiogroup"
    aria-label=${copy("calendar.show")}
  >
    ${calendarLook("month", { shown, label: copy("calendar.month") })}
    ${calendarLook("year", { shown, label: copy("calendar.year") })}
    ${calendarLook("years", { shown, label: copy("calendar.all_years") })}
  </div>`;
}

interface CalendarLookOptions {
  shown: CalendarLook;
  label: string;
}

function calendarLook(look: CalendarLook, options: CalendarLookOptions) {
  const isShown = look === options.shown;
  const colors = isShown
    ? "bg-surface text-fg shadow-sm ring-1 ring-line"
    : "text-muted hover:text-fg";
  return html`<button
    class="ui-focus min-h-11 rounded-md px-3 text-xs font-medium transition ${colors}"
    type="button"
    role="radio"
    aria-checked=${String(isShown)}
    data-calendar-look=${look}
    @click=${() => showCalendar(look)}
  >
    ${options.label}
  </button>`;
}

/** The calendar draws a button of its own: the focus goes along to it. */
function toggleCalendarFocus(): void {
  document.querySelector<HTMLElement>(CALENDAR_BUTTON)?.focus({ preventScroll: true });
}

/** For who does not know the pinch, or cannot make it. */
export function calendarButton(isCalendar: boolean) {
  const look = isCalendar ? "ui-icon-btn !bg-accent/10 !text-accent" : "ui-icon-btn";
  return html`<button
    class=${look}
    type="button"
    aria-label=${copy("calendar.show")}
    aria-pressed=${String(isCalendar)}
    data-calendar-button
    @click=${toggleCalendar}
  >
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <rect
        x="3"
        y="5"
        width="18"
        height="16"
        rx="3"
      />
      <path d="M3 10h18M8 3v4M16 3v4" />
    </svg>
  </button>`;
}

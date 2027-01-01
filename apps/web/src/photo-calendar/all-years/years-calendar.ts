import type { Photo } from "@justus/core";
import { html, type TemplateResult } from "lit-html";
import { guard } from "lit-html/directives/guard.js";
import { repeat } from "lit-html/directives/repeat.js";
import { styleMap } from "lit-html/directives/style-map.js";
import { photoKey } from "../../machines/gallery-machine";
import { prefs } from "../../machines/prefs-machine";
import { changeZoom } from "../../photo-grid/grid-resize";
import { countItems, itemsText } from "../../utils/items-text";
import { formatFullDate } from "../../utils/time";
import { knownColor } from "./day-colors";
import type { PeekedDay } from "./day-peek";
import { monthPicker } from "./month-picker";
import { type DayKey, type MonthRange, type PhotoDay, photoDays, shownPhoto } from "../photo-days";
import { BUSY_LEAST, type PhotoEvent, photoEvents } from "../photo-events";
import { stripDays } from "./strip-days";
import "./years-calendar.css";

export interface YearsCalendarOptions {
  /** 0 is Sunday, as in `CalendarMonthsOptions`. */
  weekStart: number;
  /** Album names by `folderId`; empty on an album's own page. */
  albumNames: ReadonlyMap<string, string>;
  /** The months that stand out in every year. */
  pickedMonths: MonthRange | undefined;
  /** The finger let go on a day; `tile` is its element. */
  openDay: (day: DayKey, tile: HTMLElement) => void;
  /** A year was tapped; `year` is its heading, such as "2026". */
  openYear: (year: string, pressed: HTMLElement) => void;
}

interface YearStrip {
  year: string;
  count: number;
  /** The days with photos, by month: 0 is January. */
  months: Map<number, PhotoDay[]>;
  /** Weekdays before 1 January in the first column, 0 to 6. */
  blanks: number;
}

/** The days last drawn, so that a drag over the months does not sort the photos again. */
let lastDays: { photos: readonly Photo[]; days: PhotoDay[] } | undefined;

function yearsCalendarDays(photos: readonly Photo[]): PhotoDay[] {
  const last = lastDays;
  const isSame =
    last !== undefined &&
    last.photos.length === photos.length &&
    last.photos.every((photo, index) => photo === photos[index]);
  if (isSame) return last.days;
  const days = photoDays(photos);
  lastDays = { photos, days };
  return days;
}

/** Every year as a strip of days, newest first: a week a column, and each day in the color of its photo. */
export function yearsCalendar(
  photos: readonly Photo[],
  options: YearsCalendarOptions,
): TemplateResult {
  const { pickedMonths, openDay } = options;
  const days = yearsCalendarDays(photos);
  let events: PhotoEvent[] | undefined;
  const byDay = new Map(days.map((photoDay) => [photoDay.day, photoDay] as const));
  function dayOf(day: DayKey): PeekedDay | undefined {
    const photoDay = byDay.get(day);
    if (photoDay === undefined) return undefined;
    events ??= photoEvents(days, { albumNames: options.albumNames });
    return yearsCalendarPeeked(photoDay, { events });
  }
  const covers = days.flatMap(({ cover }) => (cover === undefined ? [] : [cover]));
  const strips = yearsCalendarStrips(days, options);
  const stripOptions = { ...options, days };
  const picker = monthPicker({ picked: pickedMonths, pick: prefs.pickMonths });
  return html`<div class="max-w-3xl">
    <div class="sticky top-[env(safe-area-inset-top)] z-10 mb-3 bg-canvas py-1">${picker}</div>
    <div class="space-y-3" ${stripDays({ covers, dayOf, openDay })}>
      ${repeat(
        strips,
        (strip) => strip.year,
        (strip) => yearsCalendarStrip(strip, stripOptions),
      )}
    </div>
  </div>`;
}

interface YearsCalendarPeekedOptions {
  events: readonly PhotoEvent[];
}

function yearsCalendarPeeked(photoDay: PhotoDay, options: YearsCalendarPeekedOptions): PeekedDay {
  const { day } = photoDay;
  const [year = 0, month = 1, date = 1] = day.split("-").map(Number);
  const event = options.events.find(({ first, last }) => first <= day && day <= last);
  const items = itemsText(countItems(photoDay.photos));
  return {
    cover: photoDay.cover,
    date: formatFullDate(new Date(year, month - 1, date).getTime()),
    items: event?.name === undefined ? items : `${items}, ${event.name}`,
  };
}

function yearsCalendarStrips(
  days: readonly PhotoDay[],
  options: Pick<YearsCalendarOptions, "weekStart">,
): YearStrip[] {
  const strips = new Map<string, YearStrip>();
  for (const photoDay of days) {
    const year = photoDay.day.slice(0, 4);
    const month = Number(photoDay.day.slice(5, 7)) - 1;
    const weekday = new Date(Date.UTC(Number(year), 0, 1)).getUTCDay();
    const blanks = (weekday - options.weekStart + 7) % 7;
    const strip = strips.get(year) ?? { year, count: 0, months: new Map(), blanks };
    strips.set(year, strip);
    strip.count += photoDay.photos.length;
    const inMonth = strip.months.get(month) ?? [];
    strip.months.set(month, [...inMonth, photoDay]);
  }
  return [...strips.values()].sort((a, b) => (a.year < b.year ? 1 : -1));
}

interface YearsCalendarStripOptions extends YearsCalendarOptions {
  /** All days; the same list as long as the photos are the same. */
  days: readonly PhotoDay[];
}

function yearsCalendarStrip(strip: YearStrip, options: YearsCalendarStripOptions): TemplateResult {
  const { year, count, blanks } = strip;
  const { pickedMonths, days: allDays } = options;
  function openPressed(event: Event) {
    const pressed = event.currentTarget;
    if (pressed instanceof HTMLElement) options.openYear(year, pressed);
  }
  return html`<section>
    <h2 class="text-sm font-semibold text-fg" data-motion-key=${`group:${year}`}>
      <button
        class="ui-focus flex items-baseline gap-2 rounded-md py-1"
        type="button"
        @click=${openPressed}
      >
        <span>${year}</span>
        <span class="text-xs font-normal text-muted">${count}</span>
      </button>
    </h2>
    <div class="rounded-sm bg-subtle" data-year-strip aria-hidden="true" @click=${pressStrip}>
      ${repeat(
        strip.months,
        ([month]) => month,
        ([month, days]) => yearsCalendarMonth(days, { month, blanks, pickedMonths, allDays }),
      )}
    </div>
  </section>`;
}

interface YearsCalendarMonthOptions extends Pick<YearStrip, "blanks"> {
  month: number;
  pickedMonths: MonthRange | undefined;
  allDays: readonly PhotoDay[];
}

/** The days of a month, all faint when other months are picked. */
function yearsCalendarMonth(days: PhotoDay[], options: YearsCalendarMonthOptions): TemplateResult {
  const { month, blanks, allDays, pickedMonths: picked } = options;
  const isPicked = picked === undefined || (month >= picked.from && month <= picked.to);
  return html`<span class="contents" ?data-unpicked=${!isPicked}>
    ${guard([allDays, blanks], () =>
      repeat(days, yearsCalendarDayKey, (photoDay) => yearsCalendarDay(photoDay, { blanks })),
    )}
  </span>`;
}

/** Goes to the month calendar; the day nearest the press stays under it. */
function pressStrip(event: MouseEvent): void {
  const strip = event.currentTarget;
  if (!(strip instanceof HTMLElement)) return;
  const grid = strip.closest<HTMLElement>("[data-album-photos]");
  if (grid === null) return;
  changeZoom({ grid, next: "month", step: "bigger", at: { x: event.clientX, y: event.clientY } });
}

function yearsCalendarDayKey(photoDay: PhotoDay): string {
  const shown = shownPhoto(photoDay);
  return shown === undefined ? photoDay.day : `${photoDay.day} ${photoKey(shown)}`;
}

function yearsCalendarDay(photoDay: PhotoDay, options: Pick<YearStrip, "blanks">): TemplateResult {
  const { day, photos } = photoDay;
  const shown = shownPhoto(photoDay);
  const key = shown === undefined ? "" : photoKey(shown);
  const [year = 0, month = 1, date = 1] = day.split("-").map(Number);
  const dayOfYear = (Date.UTC(year, month - 1, date) - Date.UTC(year, 0, 1)) / 86_400_000;
  const square = options.blanks + dayOfYear;
  const look = styleMap({
    gridColumnStart: String(Math.floor(square / 7) + 1),
    gridRowStart: String((square % 7) + 1),
    backgroundColor: knownColor(key),
  });
  const few = photos.length > 1 ? "opacity-75" : "opacity-55";
  const weight = photos.length >= BUSY_LEAST ? "" : few;
  return html`<span
    class="rounded-[1px] bg-muted ${weight}"
    style=${look}
    data-day=${day}
    data-photo-tile=${key}
    data-motion-key=${key}
  ></span>`;
}

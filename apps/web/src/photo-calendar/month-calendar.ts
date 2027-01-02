import type { Photo } from "@justus/core";
import { html, nothing, type TemplateResult } from "lit-html";
import { repeat } from "lit-html/directives/repeat.js";
import { styleMap } from "lit-html/directives/style-map.js";
import { when } from "lit-html/directives/when.js";
import type { AlbumCover } from "../cover-photo/cover-photo";
import { copy } from "../copy/copy";
import { photoKey } from "../machines/gallery-machine";
import { countItems, itemsText } from "../utils/items-text";
import { formatFullDate } from "../utils/time";
import {
  type CalendarDay,
  type CalendarMonth,
  calendarMonths,
  type DayKey,
  type PhotoDay,
  photoDays,
  shownPhoto,
  squareKey,
} from "./photo-days";
import { type EventBar, eventBars, type PhotoEvent, photoEvents } from "./photo-events";

export interface MonthCalendarOptions {
  /** 0 is Sunday, as in `CalendarMonthsOptions`. */
  weekStart: number;
  /** Album names by `folderId`; empty on an album's own page. */
  albumNames: ReadonlyMap<string, string>;
  /** A day with photos was tapped; `square` is its button. */
  openDay: (day: DayKey, square: HTMLElement) => void;
}

const NUMBER_ON_PICTURE =
  "absolute left-1 top-1 rounded bg-black/50 px-1 text-xs font-semibold text-white";
const NUMBER_ON_SUBTLE =
  "absolute inset-0 flex items-center justify-center text-sm font-medium text-fg";
const ADDED_MARK =
  "absolute right-1 top-1 rounded bg-black/50 px-1 text-xs font-semibold text-white";
const MONTHS_GRID = "grid grid-cols-1 gap-8 sm:grid-cols-2 xl:grid-cols-3";

/** The photos as months of days, newest first: a heading, a weekday row, then the day squares. */
export function monthCalendar(
  photos: readonly Photo[],
  options: MonthCalendarOptions,
): TemplateResult {
  const days = photoDays(photos);
  const months = calendarMonths(days, { weekStart: options.weekStart });
  const events = photoEvents(days, { albumNames: options.albumNames });
  const monthOptions = { ...options, events };
  return html`<div class=${MONTHS_GRID}>
    ${repeat(
      months,
      (month) => month.label,
      (month) => monthCalendarMonth(month, monthOptions),
    )}
  </div>`;
}

interface MonthCalendarMonthOptions extends MonthCalendarOptions {
  events: readonly PhotoEvent[];
}

function monthCalendarMonth(
  month: CalendarMonth,
  options: MonthCalendarMonthOptions,
): TemplateResult {
  const motionKey = monthCalendarGroupKey(month.label);
  const weeks = monthCalendarWeeks(month);
  const weekOptions = { ...options, bars: eventBars(options.events, month) };
  return html`<section>
    <h2
      class="mb-2 flex items-baseline gap-2 text-sm font-semibold text-fg outline-none"
      data-motion-key=${motionKey}
      data-photo-group=${month.label}
      tabindex="-1"
    >
      <span>${month.label}</span>
      <span class="text-xs font-normal text-muted">${month.count}</span>
    </h2>
    ${monthCalendarWeekdays(options.weekStart)}
    <div class="space-y-1">
      ${repeat(weeks, monthCalendarWeekKey, (week) => monthCalendarWeek(week, weekOptions))}
    </div>
  </section>`;
}

/** One row of a month. */
interface MonthCalendarWeek {
  /** Empty squares before its first day. */
  blanks: number;
  days: CalendarDay[];
}

interface MonthCalendarWeekOptions extends MonthCalendarOptions {
  bars: ReadonlyMap<DayKey, EventBar>;
}

function monthCalendarWeeks(month: CalendarMonth): MonthCalendarWeek[] {
  const weeks: MonthCalendarWeek[] = [];
  let from = 0;
  while (from < month.days.length) {
    const blanks = from === 0 ? month.blanks : 0;
    const days = month.days.slice(from, from + 7 - blanks);
    weeks.push({ blanks, days });
    from += days.length;
  }
  return weeks;
}

function monthCalendarWeekKey(week: MonthCalendarWeek): string {
  return week.days[0]?.day ?? "";
}

/** The days of a week, and under them the bars of its events. */
function monthCalendarWeek(week: MonthCalendarWeek, options: MonthCalendarWeekOptions) {
  const blanks = Array.from({ length: week.blanks }, (_, index) => index);
  const pieces: MonthCalendarPiece[] = [];
  for (const [index, square] of week.days.entries()) {
    const bar = options.bars.get(square.day);
    if (bar !== undefined) pieces.push({ bar, column: week.blanks + index + 1 });
  }
  return html`<div class="grid grid-cols-7 gap-1">
    ${repeat(
      blanks,
      (index) => index,
      () => monthCalendarBlank(),
    )}
    ${repeat(week.days, squareKey, (square) => monthCalendarSquare(square, options))}
    ${repeat(pieces, (piece) => piece.column, monthCalendarBar)}
  </div>`;
}

/** Where a bar stands in its week: `column` is 1 to 7. */
interface MonthCalendarPiece {
  bar: EventBar;
  column: number;
}

/** An event's name, else its photos, under its days. An end is round where the event starts or ends. */
function monthCalendarBar(piece: MonthCalendarPiece): TemplateResult {
  const { bar, column } = piece;
  const { event, span } = bar;
  const words = event.name ?? itemsText(countItems(event.photos));
  const start = bar.isStart ? "rounded-l-md" : "";
  const end = bar.isEnd ? "rounded-r-md" : "";
  const place = styleMap({ gridColumnStart: String(column), gridColumnEnd: String(column + span) });
  // One square is too narrow for a name.
  const shown = span > 1 ? words : nothing;
  return html`<span
    class="h-4 truncate bg-accent/15 px-1 text-xs font-semibold leading-4 text-accent ${start} ${end}"
    style=${place}
    data-event-bar
    aria-hidden="true"
    >${shown}</span
  >`;
}

function monthCalendarGroupKey(label: string): string {
  return "group:" + label;
}

function monthCalendarWeekdays(weekStart: number): TemplateResult {
  // 1 January 2023 was a Sunday, so day `k` of that month has weekday `k`.
  const format = new Intl.DateTimeFormat("en", { weekday: "narrow" });
  const initials = Array.from({ length: 7 }, (_, index) =>
    format.format(new Date(2023, 0, 1 + ((weekStart + index) % 7))),
  );
  return html`<div
    class="mt-2 grid grid-cols-7 gap-1 text-center text-xs text-muted"
    aria-hidden="true"
  >
    ${repeat(
      initials,
      (_, index) => index,
      (initial) => monthCalendarInitial(initial),
    )}
  </div>`;
}

function monthCalendarInitial(initial: string): TemplateResult {
  return html`<span>${initial}</span>`;
}

function monthCalendarBlank(): TemplateResult {
  return html`<span class="aspect-square" aria-hidden="true"></span>`;
}

function monthCalendarSquare(square: CalendarDay, options: MonthCalendarOptions): TemplateResult {
  const photoDay = square.photos;
  const shown = photoDay === undefined ? undefined : shownPhoto(photoDay);
  if (photoDay === undefined || shown === undefined) return monthCalendarEmpty(square.date);
  const key = photoKey(shown);
  const numberClass = photoDay.cover === undefined ? NUMBER_ON_SUBTLE : NUMBER_ON_PICTURE;
  const press = monthCalendarPress(square.day, options);
  return html`<button
    class="ui-focus relative block aspect-square w-full overflow-hidden rounded-md bg-subtle p-0"
    type="button"
    data-day=${square.day}
    data-photo-tile=${key}
    data-motion-key=${key}
    aria-label=${monthCalendarName(photoDay)}
    @click=${press}
  >
    ${when(photoDay.cover, monthCalendarPicture)}
    <span class=${numberClass}>${square.date}</span>
    ${when(photoDay.isAddedDay, monthCalendarAddedMark)}
  </button>`;
}

/** The button's press: `openDay` once, with the square itself. */
function monthCalendarPress(day: DayKey, options: MonthCalendarOptions): (event: Event) => void {
  return (event) => {
    const square = event.currentTarget;
    if (!(square instanceof HTMLElement)) return;
    options.openDay(day, square);
  };
}

function monthCalendarPicture(cover: AlbumCover): TemplateResult {
  return html`<img
    class="absolute inset-0 h-full w-full object-cover"
    src=${cover.pictureUrl}
    alt=""
    loading="lazy"
    decoding="sync"
    referrerpolicy="no-referrer"
  />`;
}

function monthCalendarAddedMark(): TemplateResult {
  return html`<span class=${ADDED_MARK} data-added-day aria-hidden="true">+</span>`;
}

function monthCalendarEmpty(date: number): TemplateResult {
  return html`<span
    class="flex aspect-square items-center justify-center rounded-md bg-subtle text-sm text-muted"
    aria-hidden="true"
    >${date}</span
  >`;
}

/** What a screen reader says for a day: its full date and items, with "added" when no photo has a date taken. */
function monthCalendarName(photoDay: PhotoDay): string {
  const [year = 0, month = 1, date = 1] = photoDay.day.split("-").map(Number);
  const spokenDate = formatFullDate(new Date(year, month - 1, date).getTime());
  const dayItems = itemsText(countItems(photoDay.photos));
  if (!photoDay.isAddedDay) return `${spokenDate}, ${dayItems}`;
  return copy("calendar.added_day", { date: spokenDate, items: dayItems });
}

import type { Photo } from "@justus/core";
import { html, nothing, type TemplateResult } from "lit-html";
import { repeat } from "lit-html/directives/repeat.js";
import { when } from "lit-html/directives/when.js";
import type { AlbumCover } from "../cover-photo/cover-photo";
import { photoKey } from "../machines/gallery-machine";
import { countItems, itemsText } from "../utils/items-text";
import {
  type CalendarDay,
  type CalendarMonth,
  type CalendarYear,
  calendarYears,
  type DayKey,
  photoDays,
  shownPhoto,
  squareKey,
} from "./photo-days";
import { eventDates, type PhotoEvent, photoEvents } from "./photo-events";

export interface YearCalendarOptions {
  /** 0 is Sunday, as in `CalendarMonthsOptions`. */
  weekStart: number;
  /** Album names by `folderId`; empty on an album's own page. */
  albumNames: ReadonlyMap<string, string>;
  /** An event was tapped; `pressed` is its button. */
  openDay: (day: DayKey, pressed: HTMLElement) => void;
  /** A month was tapped; `label` is its heading, such as "August 2026". */
  openMonth: (label: string, pressed: HTMLElement) => void;
}

/** A year shows at most this many events. */
export const MOST_EVENTS = 4;

export interface YearEventsOptions {
  year: number;
}

const EVENT_PICTURE = "block aspect-[5/4] w-full rounded-lg bg-subtle object-cover";
const EVENT_BUTTON = "ui-focus block w-full self-start rounded-md p-0 text-left";
const MONTH_BUTTON = "ui-focus block w-full self-start rounded-md p-0 text-left";
const DAY_SQUARE = "relative block aspect-square overflow-hidden rounded-[3px] bg-subtle";

/**
 * The events a year shows.
 * - the events whose first day is in `options.year`; the {@link MOST_EVENTS} with the most photos (equal counts: the earlier
 *   event first)
 * - given back by first day, January first
 * - no event in the year -> []
 */
export function yearEvents(
  events: readonly PhotoEvent[],
  options: YearEventsOptions,
): PhotoEvent[] {
  const inYear = events.filter((event) => Number(event.first.slice(0, 4)) === options.year);
  const byPhotos = [...inYear].sort(
    (a, b) => b.photos.length - a.photos.length || (a.first < b.first ? -1 : 1),
  );
  const most = byPhotos.slice(0, MOST_EVENTS);
  return most.sort((a, b) => (a.first < b.first ? -1 : 1));
}

/**
 * The photos as years, newest first: each a heading, its events, and its months as mini grids of day tiles.
 * Undated photos stand on the day they were added.
 */
export function yearCalendar(
  photos: readonly Photo[],
  options: YearCalendarOptions,
): TemplateResult {
  const days = photoDays(photos);
  const years = calendarYears(days, { weekStart: options.weekStart });
  const events = photoEvents(days, { albumNames: options.albumNames });
  const yearOptions = { ...options, events };
  return html`<div class="space-y-10">
    ${repeat(
      years,
      (year) => year.year,
      (year) => yearCalendarYear(year, yearOptions),
    )}
  </div>`;
}

interface YearCalendarYearOptions extends YearCalendarOptions {
  events: readonly PhotoEvent[];
}

function yearCalendarYear(year: CalendarYear, options: YearCalendarYearOptions): TemplateResult {
  const yearEventList = yearEvents(options.events, { year: year.year });
  const eventRow =
    yearEventList.length === 0 ? nothing : yearCalendarEvents(yearEventList, options);
  return html`<section>
    ${yearCalendarHeading(year)} ${eventRow}
    <div class="grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
      ${repeat(
        year.months,
        (month) => month.key,
        (month) => yearCalendarMonth(month, options),
      )}
    </div>
  </section>`;
}

function yearCalendarGroupKey(label: string): string {
  return "group:" + label;
}

function yearCalendarHeading(year: CalendarYear): TemplateResult {
  const motionKey = yearCalendarGroupKey(String(year.year));
  const group = String(year.year);
  return html`<h2
    class="mb-3 flex items-baseline gap-2 text-2xl font-bold text-fg outline-none"
    data-motion-key=${motionKey}
    data-photo-group=${group}
    tabindex="-1"
  >
    <span>${year.year}</span>
    <span class="text-xs font-normal text-muted">${year.count}</span>
  </h2>`;
}

function yearCalendarEvents(
  events: readonly PhotoEvent[],
  options: YearCalendarOptions,
): TemplateResult {
  return html`<div class="mb-5 grid max-w-2xl grid-cols-4 gap-2">
    ${repeat(
      events,
      (event) => event.first,
      (event) => yearCalendarEvent(event, options),
    )}
  </div>`;
}

function yearCalendarEvent(event: PhotoEvent, options: YearCalendarOptions): TemplateResult {
  const dates = eventDates(event);
  const photoCount = itemsText(countItems(event.photos));
  const named = event.name !== undefined;
  const top = event.name ?? dates;
  const bottom = named ? dates : photoCount;
  const spoken = named ? `${event.name}, ${dates}, ${photoCount}` : `${dates}, ${photoCount}`;
  const picture =
    event.cover === undefined ? yearCalendarEventEmpty() : yearCalendarEventPicture(event.cover);
  const press = yearCalendarEventPress(event.last, options);
  return html`<button
    class=${EVENT_BUTTON}
    type="button"
    data-event=${event.first}
    aria-label=${spoken}
    @click=${press}
  >
    ${picture}
    <span class="mt-1 block truncate text-xs font-semibold text-fg">${top}</span>
    <span class="block truncate text-xs text-muted">${bottom}</span>
  </button>`;
}

function yearCalendarEventPicture(cover: AlbumCover): TemplateResult {
  return html`<img
    class=${EVENT_PICTURE}
    src=${cover.pictureUrl}
    alt=""
    loading="lazy"
    decoding="async"
    referrerpolicy="no-referrer"
  />`;
}

function yearCalendarEventEmpty(): TemplateResult {
  return html`<span class=${EVENT_PICTURE} aria-hidden="true"></span>`;
}

/** The button's press: `openDay` once, with the event's last day. */
function yearCalendarEventPress(day: DayKey, options: YearCalendarOptions): (event: Event) => void {
  return (event) => {
    const pressed = event.currentTarget;
    if (!(pressed instanceof HTMLElement)) return;
    options.openDay(day, pressed);
  };
}

function yearCalendarMonth(month: CalendarMonth, options: YearCalendarOptions): TemplateResult {
  const content = yearCalendarMonthContent(month);
  if (month.count === 0) {
    return html`<div class=${MONTH_BUTTON} aria-hidden="true">${content}</div>`;
  }
  const monthPhotos = month.days.flatMap((day) => day.photos?.photos ?? []);
  const photoCount = itemsText(countItems(monthPhotos));
  const spoken = `${month.label}, ${photoCount}`;
  const press = yearCalendarMonthPress(month.label, options);
  return html`<button
    class=${MONTH_BUTTON}
    type="button"
    data-month=${month.key}
    aria-label=${spoken}
    @click=${press}
  >
    ${content}
  </button>`;
}

function yearCalendarMonthContent(month: CalendarMonth): TemplateResult {
  const motionKey = yearCalendarGroupKey(month.label);
  const name = month.label.split(" ")[0] ?? month.label;
  const blanks = Array.from({ length: month.blanks }, (_, index) => index);
  return html`<span class="mb-1 block text-xs font-semibold text-fg" data-motion-key=${motionKey}>${name}</span>
    <span class="grid grid-cols-7 gap-px">
      ${repeat(
        blanks,
        (index) => index,
        () => yearCalendarBlank(),
      )}
      ${repeat(month.days, squareKey, (square) => yearCalendarDay(square))}
    </span>`;
}

function yearCalendarBlank(): TemplateResult {
  return html`<span></span>`;
}

function yearCalendarDay(square: CalendarDay): TemplateResult {
  const photoDay = square.photos;
  const shown = photoDay === undefined ? undefined : shownPhoto(photoDay);
  if (photoDay === undefined || shown === undefined) {
    return html`<span class=${DAY_SQUARE}></span>`;
  }
  const key = photoKey(shown);
  return html`<span
    class=${DAY_SQUARE}
    data-day=${square.day}
    data-photo-tile=${key}
    data-motion-key=${key}
  >
    ${when(photoDay.cover, yearCalendarDayPicture)}
  </span>`;
}

function yearCalendarDayPicture(cover: AlbumCover): TemplateResult {
  return html`<img
    class="absolute inset-0 h-full w-full object-cover"
    src=${cover.pictureUrl}
    alt=""
    loading="lazy"
    decoding="async"
    referrerpolicy="no-referrer"
  />`;
}

/** The button's press: `openMonth` once, with the month's label and the button. */
function yearCalendarMonthPress(
  label: string,
  options: YearCalendarOptions,
): (event: Event) => void {
  return (event) => {
    const pressed = event.currentTarget;
    if (!(pressed instanceof HTMLElement)) return;
    options.openMonth(label, pressed);
  };
}

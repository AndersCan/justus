import type { Photo } from "@justus/core";
import { type AlbumCover, albumCover } from "../cover-photo/cover-photo";
import { photoKey } from "../machines/gallery-machine";
import { takenTime } from "../utils/photo-scope";
import { formatMonthGroup } from "../utils/time";

/** A calendar day as `YYYY-MM-DD`. */
export type DayKey = string;

/** Months of any year, both ends included: 0 is January. `from` is never after `to`. */
export interface MonthRange {
  from: number;
  to: number;
}

/** Everything taken on one day. */
export interface PhotoDay {
  day: DayKey;
  /** Newest first. */
  photos: Photo[];
  /** The photo that stands for the day. Undefined when no photo of the day has a small picture. */
  cover: AlbumCover | undefined;
  /** True when no photo of the day says when it was taken: they stand on the day they were added. */
  isAddedDay: boolean;
}

/** One square of the calendar. `photos` is undefined on a day without any. */
export interface CalendarDay {
  day: DayKey;
  /** 1 to 31. */
  date: number;
  photos: PhotoDay | undefined;
}

export interface CalendarMonth {
  /** `YYYY-MM`. */
  key: string;
  /** The month's heading, such as "August 2026". */
  label: string;
  /** Empty squares before the 1st, 0 to 6. */
  blanks: number;
  /** Every day of the month, the 1st first. */
  days: CalendarDay[];
  /** How many photos and videos the month has. */
  count: number;
}

export interface CalendarYear {
  year: number;
  /** January first. */
  months: CalendarMonth[];
  /** How many photos and videos the year has. */
  count: number;
}

export interface CalendarMonthsOptions {
  /** The first day of a week: 0 is Sunday, 1 Monday, 6 Saturday. */
  weekStart: number;
}

/** The day a photo stands on: the local date it was taken, as the grid's months have it; else the date it was added. */
export function dayOf(photo: Pick<Photo, "takenAt" | "addedAt">): DayKey {
  return dayOfTaken(photo.takenAt) ?? dayOfTime(photo.addedAt);
}

/** Whether the photo says when it was taken; else {@link dayOf} is the day it was added. */
export function hasTakenDay(photo: Pick<Photo, "takenAt">): boolean {
  return dayOfTaken(photo.takenAt) !== undefined;
}

function dayOfTaken(takenAt: string | undefined): DayKey | undefined {
  const time = takenAt === undefined ? NaN : Date.parse(takenAt);
  return Number.isNaN(time) ? undefined : dayOfTime(time);
}

function dayOfTime(time: number): DayKey {
  const date = new Date(time);
  const year = String(date.getFullYear()).padStart(4, "0");
  const month = dayOfPad(date.getMonth() + 1);
  const dayOfMonth = dayOfPad(date.getDate());
  return `${year}-${month}-${dayOfMonth}`;
}

function dayOfPad(value: number): string {
  return String(value).padStart(2, "0");
}

/** The photo a day shows: its cover, else its newest. */
export function shownPhoto(photoDay: PhotoDay): Photo | undefined {
  return photoDay.cover?.photo ?? photoDay.photos[0];
}

/** Goes by the photo too: a square whose photo changed is a new one, as the old photo leaves with its square. */
export function squareKey(square: CalendarDay): string {
  const shown = square.photos === undefined ? undefined : shownPhoto(square.photos);
  return shown === undefined ? square.day : `${square.day} ${photoKey(shown)}`;
}

/** Groups the photos in one pass: each photo's times are read once, then one stable sort by taken time. */
export function photoDays(photos: readonly Photo[]): PhotoDay[] {
  const entries = photos.map((photo) => {
    const taken = dayOfTaken(photo.takenAt);
    return {
      photo,
      time: takenTime(photo),
      day: taken ?? dayOfTime(photo.addedAt),
      added: taken === undefined,
    };
  });
  entries.sort((a, b) => b.time - a.time);

  const groups = new Map<DayKey, { photos: Photo[]; isAddedDay: boolean }>();
  for (const entry of entries) {
    const group = groups.get(entry.day);
    if (group) {
      group.photos.push(entry.photo);
      group.isAddedDay &&= entry.added;
    } else {
      groups.set(entry.day, { photos: [entry.photo], isAddedDay: entry.added });
    }
  }

  const sorted = [...groups].sort(([a], [b]) => (a < b ? 1 : -1));
  const result: PhotoDay[] = [];
  for (const [day, group] of sorted) {
    result.push({
      day,
      photos: group.photos,
      cover: photoDaysCover(group.photos),
      isAddedDay: group.isAddedDay,
    });
  }
  return result;
}

/** The newest photo with a small picture, as `albumCover` picks it when no photo is marked as on the card. */
function photoDaysCover(photos: readonly Photo[]): AlbumCover | undefined {
  const unmarked = photos.map(photoDaysUnmarked);
  const cover = albumCover(unmarked);
  if (cover === undefined) return undefined;
  return { photo: photos[unmarked.indexOf(cover.photo)], pictureUrl: cover.pictureUrl };
}

function photoDaysUnmarked(photo: Photo): Photo {
  return { ...photo, isOnCard: undefined };
}

/** Groups the days by month with a Map, newest month first; calendar dates are computed in UTC, so no zone moves them. */
export function calendarMonths(
  days: readonly PhotoDay[],
  options: CalendarMonthsOptions,
): CalendarMonth[] {
  const byDay = new Map(days.map((photoDay) => [photoDay.day, photoDay] as const));
  const monthKeys = [...new Set(days.map((photoDay) => photoDay.day.slice(0, 7)))];
  monthKeys.sort((a, b) => (a < b ? 1 : -1));

  return monthKeys.map((key) => calendarMonth(key, { byDay, weekStart: options.weekStart }));
}

/** The years with photos, newest first, each with its months: from the oldest photo's to the newest photo's. */
export function calendarYears(
  days: readonly PhotoDay[],
  options: CalendarMonthsOptions,
): CalendarYear[] {
  const byDay = new Map(days.map((photoDay) => [photoDay.day, photoDay] as const));
  const inOrder = days.map((photoDay) => photoDay.day.slice(0, 7));
  inOrder.sort();
  const oldestMonth = inOrder[0] ?? "";
  const newestMonth = inOrder[inOrder.length - 1] ?? "";
  const years = [...new Set(days.map((photoDay) => photoDay.day.slice(0, 4)))].sort().reverse();
  return years.map((year) => {
    const months = Array.from({ length: 12 }, (_, index) => `${year}-${dayOfPad(index + 1)}`)
      .filter((key) => key >= oldestMonth && key <= newestMonth)
      .map((key) => calendarMonth(key, { byDay, weekStart: options.weekStart }));
    return { year: Number(year), months, count: months.reduce((sum, { count }) => sum + count, 0) };
  });
}

interface CalendarMonthOptions extends CalendarMonthsOptions {
  byDay: ReadonlyMap<DayKey, PhotoDay>;
}

function calendarMonth(key: string, options: CalendarMonthOptions): CalendarMonth {
  const [year = 0, month = 1] = key.split("-").map(Number);
  const days = calendarMonthsDays(key, options.byDay);
  const firstWeekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  return {
    key,
    label: formatMonthGroup(new Date(year, month - 1, 1).getTime()),
    blanks: (firstWeekday - options.weekStart + 7) % 7,
    days,
    count: days.reduce((sum, square) => sum + (square.photos?.photos.length ?? 0), 0),
  };
}

function calendarMonthsDays(monthKey: string, byDay: ReadonlyMap<DayKey, PhotoDay>): CalendarDay[] {
  const [year = 0, month = 1] = monthKey.split("-").map(Number);
  const length = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const grid: CalendarDay[] = [];
  for (let date = 1; date <= length; date++) {
    const dayOfDate = dayOfPad(date);
    const day = `${monthKey}-${dayOfDate}`;
    grid.push({ day, date, photos: byDay.get(day) });
  }
  return grid;
}

/** The first day of the week for a language tag: `firstDay` of its week info modulo 7; 1 when unknown. */
export function weekStartOf(language: string): number {
  let locale: Intl.Locale;
  try {
    locale = new Intl.Locale(language);
  } catch {
    return 1;
  }
  if (!weekStartOfHasInfo(locale)) return 1;
  const info = locale.getWeekInfo?.() ?? locale.weekInfo;
  return (info?.firstDay ?? 1) % 7;
}

interface WeekStartOfLocale extends Intl.Locale {
  getWeekInfo?: () => { firstDay: number };
  weekInfo?: { firstDay: number };
}

function weekStartOfHasInfo(locale: Intl.Locale): locale is WeekStartOfLocale {
  return "getWeekInfo" in locale || "weekInfo" in locale;
}

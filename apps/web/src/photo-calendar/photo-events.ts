import type { Photo } from "@justus/core";
import { type AlbumCover, albumCover } from "../cover-photo/cover-photo";
import { photoKey } from "../machines/gallery-machine";
import { MONTHS_SHORT } from "../utils/time";
import { type CalendarMonth, type DayKey, hasTakenDay, type PhotoDay } from "./photo-days";

/** Busy days in a row: a trip, a party. */
export interface PhotoEvent {
  /** The first and the last busy day; the same for one day. */
  first: DayKey;
  last: DayKey;
  /** The photos of its days that say when they were taken, newest first. */
  photos: Photo[];
  cover: AlbumCover | undefined;
  /** The album it is named after; undefined when no album tells. */
  name: string | undefined;
}

export interface PhotoEventsOptions {
  /** Album names by `folderId`. Empty on an album's own page: its name would say nothing there. */
  albumNames: ReadonlyMap<string, string>;
}

/** A busy day has this many times the photos of a usual one, */
export const BUSY_FACTOR = 3;
/** and at least this many. */
export const BUSY_LEAST = 6;
/** This many are busy whatever is usual: most days of some libraries are a trip's. */
export const BUSY_ALWAYS = 20;
/** An album that goes on for longer than this many days is no event, and names none. */
export const LONGEST_NAMED_DAYS = 45;

/** A day with dated photos, by its day number (days since 1970-01-01 UTC). */
interface PhotoEventsDay {
  number: number;
  photos: Photo[];
}

/** Busy days in a row, by the day numbers they start and end on. */
interface PhotoEventsRun {
  first: number;
  last: number;
}

/**
 * Finds the events of a library: runs of busy days, each with its photos, cover and album name. Only dated photos
 * count, and dates are calendar days in UTC, so no zone or daylight saving moves them. Events come oldest first.
 */
export function photoEvents(days: readonly PhotoDay[], options: PhotoEventsOptions): PhotoEvent[] {
  const dated = photoEventsDated(days);
  const spans = photoEventsSpans(dated);
  const namable = photoEventsNamable(options.albumNames, spans);
  const runs = photoEventsJoined(dated, { runs: photoEventsBusy(dated), namable });
  return runs.map((run) => {
    const photos = photoEventsPhotos(dated, run);
    const folderId = photoEventsAlbum(photos, namable);
    return {
      first: photoEventsDayKey(run.first),
      last: photoEventsDayKey(run.last),
      photos,
      cover: photoEventsCover(photos, { folderId }),
      name: folderId === undefined ? undefined : options.albumNames.get(folderId),
    };
  });
}

function photoEventsDayNumber(key: DayKey): number {
  const [year = 0, month = 1, dayOfMonth = 1] = key.split("-").map(Number);
  return Date.UTC(year, month - 1, dayOfMonth) / 86_400_000;
}

function photoEventsDayKey(day: number): DayKey {
  return new Date(day * 86_400_000).toISOString().slice(0, 10);
}

/** The days that have a dated photo, oldest first; undated photos are left out of every count. */
function photoEventsDated(days: readonly PhotoDay[]): PhotoEventsDay[] {
  const dated: PhotoEventsDay[] = [];
  for (const photoDay of days) {
    const photos = photoDay.photos.filter(hasTakenDay);
    if (photos.length > 0) dated.push({ number: photoEventsDayNumber(photoDay.day), photos });
  }
  return dated.sort((a, b) => a.number - b.number);
}

function photoEventsUsual(counts: readonly number[]): number {
  const sorted = [...counts].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 2)] ?? 0;
}

/** Busy days with at most one quiet day between them make one run; two quiet days in between split it. */
function photoEventsBusy(dated: readonly PhotoEventsDay[]): PhotoEventsRun[] {
  const usual = photoEventsUsual(dated.map((day) => day.photos.length));
  const least = Math.max(BUSY_LEAST, Math.min(BUSY_ALWAYS, BUSY_FACTOR * usual));
  const runs: PhotoEventsRun[] = [];
  for (const day of dated) {
    if (day.photos.length < least) continue;
    const run = runs[runs.length - 1];
    if (run && day.number - run.last <= 2) run.last = day.number;
    else runs.push({ first: day.number, last: day.number });
  }
  return runs;
}

interface PhotoEventsJoinedOptions {
  runs: readonly PhotoEventsRun[];
  namable: ReadonlySet<string>;
}

/** Runs next to each other that one album names are one event: a trip has quiet days too. */
function photoEventsJoined(
  dated: readonly PhotoEventsDay[],
  options: PhotoEventsJoinedOptions,
): PhotoEventsRun[] {
  const { runs, namable } = options;
  const joined: PhotoEventsRun[] = [];
  let lastAlbum: string | undefined;
  for (const run of runs) {
    const album = photoEventsAlbum(photoEventsPhotos(dated, run), namable);
    const last = joined[joined.length - 1];
    const goesOn = album !== undefined && album === lastAlbum;
    if (last !== undefined && goesOn) last.last = run.last;
    else joined.push({ ...run });
    lastAlbum = album;
  }
  return joined;
}

/** The first and last day each album's dated photos lie on, over the whole library. */
function photoEventsSpans(dated: readonly PhotoEventsDay[]): Map<string, PhotoEventsRun> {
  const spans = new Map<string, PhotoEventsRun>();
  for (const day of dated) {
    for (const photo of day.photos) {
      if (photo.folderId === undefined) continue;
      const span = spans.get(photo.folderId);
      if (span) {
        span.first = Math.min(span.first, day.number);
        span.last = Math.max(span.last, day.number);
      } else {
        spans.set(photo.folderId, { first: day.number, last: day.number });
      }
    }
  }
  return spans;
}

function photoEventsNamable(
  albumNames: ReadonlyMap<string, string>,
  spans: ReadonlyMap<string, PhotoEventsRun>,
): Set<string> {
  const namable = new Set<string>();
  for (const folderId of albumNames.keys()) {
    const span = spans.get(folderId);
    if (span && span.last - span.first + 1 <= LONGEST_NAMED_DAYS) namable.add(folderId);
  }
  return namable;
}

/** The photos of every day in the run, the quiet days between included, newest first. */
function photoEventsPhotos(dated: readonly PhotoEventsDay[], run: PhotoEventsRun): Photo[] {
  const inRun = dated.filter((day) => day.number >= run.first && day.number <= run.last);
  const newestFirst: Photo[] = [];
  for (let index = inRun.length - 1; index >= 0; index--) {
    newestFirst.push(...(inRun[index]?.photos ?? []));
  }
  return newestFirst;
}

/** The album more than half of the photos are in, when it may be named; else undefined. */
function photoEventsAlbum(
  photos: readonly Photo[],
  namable: ReadonlySet<string>,
): string | undefined {
  const counts = new Map<string, number>();
  for (const photo of photos) {
    if (photo.folderId === undefined) continue;
    counts.set(photo.folderId, (counts.get(photo.folderId) ?? 0) + 1);
  }
  for (const [folderId, count] of counts) {
    if (count * 2 > photos.length) return namable.has(folderId) ? folderId : undefined;
  }
  return undefined;
}

interface PhotoEventsCoverOptions {
  folderId: string | undefined;
}

/** The cover over the photos of the named album, or over all photos; `isOnCard` is ignored. */
function photoEventsCover(
  photos: readonly Photo[],
  options: PhotoEventsCoverOptions,
): AlbumCover | undefined {
  const { folderId } = options;
  const pool =
    folderId === undefined ? photos : photos.filter((photo) => photo.folderId === folderId);
  const unmarked = pool.map((photo) => ({ ...photo, isOnCard: undefined }));
  const cover = albumCover(unmarked);
  if (cover === undefined) return undefined;
  const photo = pool.find((candidate) => photoKey(candidate) === photoKey(cover.photo));
  return photo === undefined ? undefined : { photo, pictureUrl: cover.pictureUrl };
}

/** A piece of an event's bar in the calendar: the days of one week row. */
export interface EventBar {
  event: PhotoEvent;
  /** The day the piece starts on. */
  day: DayKey;
  /** How many squares it covers, 1 to 7. */
  span: number;
  /** Whether the event starts, and ends, with this piece: its end is round then. */
  isStart: boolean;
  isEnd: boolean;
}

/** The bars of one month, keyed by the day each starts on. A one-day event has none. */
export function eventBars(
  events: readonly PhotoEvent[],
  month: Pick<CalendarMonth, "blanks" | "days">,
): Map<DayKey, EventBar> {
  const bars = new Map<DayKey, EventBar>();
  const firstDay = month.days[0];
  const lastDay = month.days[month.days.length - 1];
  if (firstDay === undefined || lastDay === undefined) return bars;
  const monthFirst = photoEventsDayNumber(firstDay.day);
  const monthLast = photoEventsDayNumber(lastDay.day);
  const squareBase = monthFirst - month.blanks - 1;
  for (const event of events) {
    const first = photoEventsDayNumber(event.first);
    const last = photoEventsDayNumber(event.last);
    const isOneDay = first === last;
    const isOutsideMonth = last < monthFirst || first > monthLast;
    if (isOneDay || isOutsideMonth) continue;
    const range: [number, number] = [Math.max(first, monthFirst), Math.min(last, monthLast)];
    for (const [start, end] of eventBarsPieces(range, { squareBase })) {
      const day = photoEventsDayKey(start);
      bars.set(day, {
        event,
        day,
        span: end - start + 1,
        isStart: start === first,
        isEnd: end === last,
      });
    }
  }
  return bars;
}

interface EventBarsPiecesOptions {
  squareBase: number;
}

/** Cuts a range of day numbers where a week row ends: a square is `day - squareBase`, and rows end on multiples of 7. */
function eventBarsPieces(
  range: readonly [number, number],
  options: EventBarsPiecesOptions,
): Array<[number, number]> {
  const [from, until] = range;
  const pieces: Array<[number, number]> = [];
  let start = from;
  while (start <= until) {
    let end = start;
    while (end < until && (end - options.squareBase) % 7 !== 0) end++;
    pieces.push([start, end]);
    start = end + 1;
  }
  return pieces;
}

/** When an event was, in the short month names of `MONTHS_SHORT`. */
export function eventDates(event: Pick<PhotoEvent, "first" | "last">): string {
  const first = eventDatesParts(event.first);
  const last = eventDatesParts(event.last);
  if (event.first === event.last) return eventDatesLabel(first);
  if (first.year === last.year && first.month === last.month) {
    return `${first.day}–${last.day} ${MONTHS_SHORT[first.month - 1]}`;
  }
  return `${eventDatesLabel(first)} – ${eventDatesLabel(last)}`;
}

interface EventDatesParts {
  year: number;
  month: number;
  day: number;
}

function eventDatesParts(key: DayKey): EventDatesParts {
  const [year = 0, month = 1, day = 1] = key.split("-").map(Number);
  return { year, month, day };
}

function eventDatesLabel(parts: EventDatesParts): string {
  return `${parts.day} ${MONTHS_SHORT[parts.month - 1]}`;
}

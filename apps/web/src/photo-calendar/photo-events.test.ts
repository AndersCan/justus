import type { Photo } from "@justus/core";
import { expect, test } from "vite-plus/test";
import { type CalendarMonth, calendarMonths, photoDays } from "./photo-days";
import { eventBars, eventDates, type PhotoEvent, photoEvents } from "./photo-events";

interface PhotoEventsTestDayOptions {
  day: string;
  count: number;
}

interface PhotoEventsTestAtOptions {
  day: string;
  index: number;
  overrides?: Partial<Photo>;
}

interface PhotoEventsTestUndatedOptions {
  count: number;
  addedAt: number;
}

interface PhotoEventsTestEventOptions {
  first: string;
  last: string;
}

interface PhotoEventsTestBarsOptions {
  events: readonly PhotoEvent[];
  day: string;
}

function photoEventsTestPhoto(overrides: Partial<Photo>): Photo {
  return {
    id: "photo",
    url: "http://127.0.0.1/photo.jpg",
    name: "photo.jpg",
    mime: "image/jpeg",
    size: 1,
    addedAt: 0,
    member: { key: "member", name: "Member" },
    ...overrides,
  };
}

/** A photo taken on `day` at 10:`index`, with a small picture. */
function photoEventsTestAt(options: PhotoEventsTestAtOptions): Photo {
  const id = `${options.day}-${options.index}`;
  const minutes = String(options.index).padStart(2, "0");
  return photoEventsTestPhoto({
    id,
    takenAt: `${options.day}T10:${minutes}:00`,
    thumbUrl: `http://127.0.0.1/${id}.jpg`,
    ...options.overrides,
  });
}

/** `count` photos taken on `day`, each with a small picture. */
function photoEventsTestDay(options: PhotoEventsTestDayOptions): Photo[] {
  return Array.from({ length: options.count }, (_, index) =>
    photoEventsTestAt({ day: options.day, index }),
  );
}

/** The ids of the `count` photos of `photoEventsTestDay`, newest first. */
function photoEventsTestIds(options: PhotoEventsTestDayOptions): string[] {
  return Array.from(
    { length: options.count },
    (_, index) => `${options.day}-${options.count - 1 - index}`,
  );
}

function photoEventsTestUndated(options: PhotoEventsTestUndatedOptions): Photo[] {
  return Array.from({ length: options.count }, (_, index) =>
    photoEventsTestPhoto({ id: `undated-${index}`, addedAt: options.addedAt }),
  );
}

function photoEventsTestSummary(event: PhotoEvent) {
  return {
    first: event.first,
    last: event.last,
    photos: event.photos.map((photo) => photo.id),
    cover:
      event.cover === undefined
        ? undefined
        : { photo: event.cover.photo.id, pictureUrl: event.cover.pictureUrl },
    name: event.name,
  };
}

/** Runs `photoEvents` over the photos, with the one album "trip" named "Trip". */
function photoEventsTestRun(photos: readonly Photo[]) {
  const albumNames = new Map([["trip", "Trip"]]);
  return photoEvents(photoDays([...photos]), { albumNames }).map(photoEventsTestSummary);
}

function photoEventsTestEvent(options: PhotoEventsTestEventOptions): PhotoEvent {
  return {
    first: options.first,
    last: options.last,
    photos: [],
    cover: undefined,
    name: undefined,
  };
}

function photoEventsTestMonth(day: string): Pick<CalendarMonth, "blanks" | "days"> {
  const [month] = calendarMonths(
    photoDays([photoEventsTestPhoto({ id: day, takenAt: `${day}T10:00:00` })]),
    {
      weekStart: 1,
    },
  );
  return month ?? { blanks: 0, days: [] };
}

function photoEventsTestBars(options: PhotoEventsTestBarsOptions) {
  return [...eventBars(options.events, photoEventsTestMonth(options.day))].map(([key, bar]) => ({
    day: key,
    span: bar.span,
    isStart: bar.isStart,
    isEnd: bar.isEnd,
  }));
}

test("photoEvents finds no events in an empty library", () => {
  expect(photoEvents([], { albumNames: new Map() })).toEqual([]);
});

test("photoEvents does not count undated photos, so a pile of them is no event", () => {
  const addedAt = new Date(2026, 4, 20, 12).getTime();
  const photos = [
    ...photoEventsTestUndated({ count: 10, addedAt }),
    ...photoEventsTestDay({ day: "2026-05-01", count: 1 }),
  ];
  expect(photoEventsTestRun(photos)).toEqual([]);
});

test("photoEvents does not let undated photos on a busy day make it busy", () => {
  const addedAt = new Date(2026, 4, 20, 12).getTime();
  const photos = [
    ...photoEventsTestUndated({ count: 5, addedAt }),
    ...photoEventsTestDay({ day: "2026-05-20", count: 5 }),
  ];
  expect(photoEventsTestRun(photos)).toEqual([]);
});

test("photoEvents leaves undated photos out of an event's photos", () => {
  const addedAt = new Date(2026, 4, 20, 12).getTime();
  const photos = [
    ...photoEventsTestDay({ day: "2026-05-01", count: 1 }),
    ...photoEventsTestDay({ day: "2026-05-08", count: 1 }),
    ...photoEventsTestDay({ day: "2026-05-20", count: 6 }),
    ...photoEventsTestUndated({ count: 3, addedAt }),
  ];
  expect(photoEventsTestRun(photos)).toEqual([
    {
      first: "2026-05-20",
      last: "2026-05-20",
      photos: photoEventsTestIds({ day: "2026-05-20", count: 6 }),
      cover: { photo: "2026-05-20-5", pictureUrl: "http://127.0.0.1/2026-05-20-5.jpg" },
      name: undefined,
    },
  ]);
});

test("photoEvents takes the usual count as the lower middle of an even number of days", () => {
  const photos = [
    ...photoEventsTestDay({ day: "2026-05-01", count: 2 }),
    ...photoEventsTestDay({ day: "2026-05-10", count: 2 }),
    ...photoEventsTestDay({ day: "2026-05-20", count: 7 }),
    ...photoEventsTestDay({ day: "2026-05-21", count: 7 }),
  ];
  expect(photoEventsTestRun(photos)).toEqual([
    {
      first: "2026-05-20",
      last: "2026-05-21",
      photos: [
        ...photoEventsTestIds({ day: "2026-05-21", count: 7 }),
        ...photoEventsTestIds({ day: "2026-05-20", count: 7 }),
      ],
      cover: { photo: "2026-05-21-6", pictureUrl: "http://127.0.0.1/2026-05-21-6.jpg" },
      name: undefined,
    },
  ]);
});

test("photoEvents needs a busy day to have three times the usual count", () => {
  const photos = [
    ...photoEventsTestDay({ day: "2026-05-01", count: 3 }),
    ...photoEventsTestDay({ day: "2026-05-03", count: 3 }),
    ...photoEventsTestDay({ day: "2026-05-05", count: 3 }),
    ...photoEventsTestDay({ day: "2026-05-10", count: 8 }),
    ...photoEventsTestDay({ day: "2026-05-20", count: 9 }),
  ];
  expect(photoEventsTestRun(photos)).toEqual([
    {
      first: "2026-05-20",
      last: "2026-05-20",
      photos: photoEventsTestIds({ day: "2026-05-20", count: 9 }),
      cover: { photo: "2026-05-20-8", pictureUrl: "http://127.0.0.1/2026-05-20-8.jpg" },
      name: undefined,
    },
  ]);
});

test("photoEvents needs a busy day to have at least six photos", () => {
  const photos = [
    ...photoEventsTestDay({ day: "2026-05-01", count: 1 }),
    ...photoEventsTestDay({ day: "2026-05-02", count: 1 }),
    ...photoEventsTestDay({ day: "2026-05-03", count: 1 }),
    ...photoEventsTestDay({ day: "2026-05-10", count: 5 }),
    ...photoEventsTestDay({ day: "2026-05-20", count: 6 }),
  ];
  expect(photoEventsTestRun(photos)).toEqual([
    {
      first: "2026-05-20",
      last: "2026-05-20",
      photos: photoEventsTestIds({ day: "2026-05-20", count: 6 }),
      cover: { photo: "2026-05-20-5", pictureUrl: "http://127.0.0.1/2026-05-20-5.jpg" },
      name: undefined,
    },
  ]);
});

test("photoEvents joins busy days with one quiet day between into one event", () => {
  const photos = [
    ...photoEventsTestDay({ day: "2026-05-01", count: 1 }),
    ...photoEventsTestDay({ day: "2026-05-02", count: 1 }),
    ...photoEventsTestDay({ day: "2026-05-03", count: 1 }),
    ...photoEventsTestDay({ day: "2026-05-20", count: 6 }),
    ...photoEventsTestDay({ day: "2026-05-21", count: 2 }),
    ...photoEventsTestDay({ day: "2026-05-22", count: 6 }),
  ];
  expect(photoEventsTestRun(photos)).toEqual([
    {
      first: "2026-05-20",
      last: "2026-05-22",
      photos: [
        ...photoEventsTestIds({ day: "2026-05-22", count: 6 }),
        ...photoEventsTestIds({ day: "2026-05-21", count: 2 }),
        ...photoEventsTestIds({ day: "2026-05-20", count: 6 }),
      ],
      cover: { photo: "2026-05-22-5", pictureUrl: "http://127.0.0.1/2026-05-22-5.jpg" },
      name: undefined,
    },
  ]);
});

test("photoEvents splits busy days with two quiet days between into two events", () => {
  const photos = [
    ...photoEventsTestDay({ day: "2026-05-01", count: 1 }),
    ...photoEventsTestDay({ day: "2026-05-02", count: 1 }),
    ...photoEventsTestDay({ day: "2026-05-03", count: 1 }),
    ...photoEventsTestDay({ day: "2026-05-20", count: 6 }),
    ...photoEventsTestDay({ day: "2026-05-21", count: 1 }),
    ...photoEventsTestDay({ day: "2026-05-22", count: 1 }),
    ...photoEventsTestDay({ day: "2026-05-23", count: 6 }),
  ];
  expect(photoEventsTestRun(photos)).toEqual([
    {
      first: "2026-05-20",
      last: "2026-05-20",
      photos: photoEventsTestIds({ day: "2026-05-20", count: 6 }),
      cover: { photo: "2026-05-20-5", pictureUrl: "http://127.0.0.1/2026-05-20-5.jpg" },
      name: undefined,
    },
    {
      first: "2026-05-23",
      last: "2026-05-23",
      photos: photoEventsTestIds({ day: "2026-05-23", count: 6 }),
      cover: { photo: "2026-05-23-5", pictureUrl: "http://127.0.0.1/2026-05-23-5.jpg" },
      name: undefined,
    },
  ]);
});

test("photoEvents runs an event over a month's end", () => {
  const photos = [
    ...photoEventsTestDay({ day: "2026-07-01", count: 1 }),
    ...photoEventsTestDay({ day: "2026-07-02", count: 1 }),
    ...photoEventsTestDay({ day: "2026-07-03", count: 1 }),
    ...photoEventsTestDay({ day: "2026-07-31", count: 6 }),
    ...photoEventsTestDay({ day: "2026-08-01", count: 6 }),
  ];
  expect(photoEventsTestRun(photos)).toEqual([
    {
      first: "2026-07-31",
      last: "2026-08-01",
      photos: [
        ...photoEventsTestIds({ day: "2026-08-01", count: 6 }),
        ...photoEventsTestIds({ day: "2026-07-31", count: 6 }),
      ],
      cover: { photo: "2026-08-01-5", pictureUrl: "http://127.0.0.1/2026-08-01-5.jpg" },
      name: undefined,
    },
  ]);
});

test("photoEvents runs an event over a year's end", () => {
  const photos = [
    ...photoEventsTestDay({ day: "2026-12-01", count: 1 }),
    ...photoEventsTestDay({ day: "2026-12-02", count: 1 }),
    ...photoEventsTestDay({ day: "2026-12-03", count: 1 }),
    ...photoEventsTestDay({ day: "2026-12-31", count: 6 }),
    ...photoEventsTestDay({ day: "2027-01-01", count: 6 }),
  ];
  expect(photoEventsTestRun(photos)).toEqual([
    {
      first: "2026-12-31",
      last: "2027-01-01",
      photos: [
        ...photoEventsTestIds({ day: "2027-01-01", count: 6 }),
        ...photoEventsTestIds({ day: "2026-12-31", count: 6 }),
      ],
      cover: { photo: "2027-01-01-5", pictureUrl: "http://127.0.0.1/2027-01-01-5.jpg" },
      name: undefined,
    },
  ]);
});

test("photoEvents keeps a leap February 29 inside an event, with its quiet day", () => {
  const photos = [
    ...photoEventsTestDay({ day: "2028-01-10", count: 1 }),
    ...photoEventsTestDay({ day: "2028-01-11", count: 1 }),
    ...photoEventsTestDay({ day: "2028-01-12", count: 1 }),
    ...photoEventsTestDay({ day: "2028-02-28", count: 6 }),
    ...photoEventsTestDay({ day: "2028-02-29", count: 1 }),
    ...photoEventsTestDay({ day: "2028-03-01", count: 6 }),
  ];
  expect(photoEventsTestRun(photos)).toEqual([
    {
      first: "2028-02-28",
      last: "2028-03-01",
      photos: [
        ...photoEventsTestIds({ day: "2028-03-01", count: 6 }),
        ...photoEventsTestIds({ day: "2028-02-29", count: 1 }),
        ...photoEventsTestIds({ day: "2028-02-28", count: 6 }),
      ],
      cover: { photo: "2028-03-01-5", pictureUrl: "http://127.0.0.1/2028-03-01-5.jpg" },
      name: undefined,
    },
  ]);
});

test("photoEvents lists events oldest first, whatever the order of the photos", () => {
  const photos = [
    ...photoEventsTestDay({ day: "2026-05-01", count: 1 }),
    ...photoEventsTestDay({ day: "2026-05-02", count: 1 }),
    ...photoEventsTestDay({ day: "2026-05-03", count: 1 }),
    ...photoEventsTestDay({ day: "2026-06-10", count: 6 }),
    ...photoEventsTestDay({ day: "2026-05-20", count: 6 }),
  ];
  expect(photoEventsTestRun(photos).map((event) => event.first)).toEqual([
    "2026-05-20",
    "2026-06-10",
  ]);
});

test("photoEvents names an event after the album more than half of its photos are in", () => {
  const album = photoEventsTestDay({ day: "2026-05-20", count: 6 }).map((photo) => ({
    ...photo,
    folderId: "trip",
  }));
  const photos = [
    ...photoEventsTestDay({ day: "2026-05-01", count: 1 }),
    ...photoEventsTestDay({ day: "2026-05-02", count: 1 }),
    ...photoEventsTestDay({ day: "2026-05-03", count: 1 }),
    ...album,
  ];
  expect(photoEventsTestRun(photos)).toEqual([
    {
      first: "2026-05-20",
      last: "2026-05-20",
      photos: photoEventsTestIds({ day: "2026-05-20", count: 6 }),
      cover: { photo: "2026-05-20-5", pictureUrl: "http://127.0.0.1/2026-05-20-5.jpg" },
      name: "Trip",
    },
  ]);
});

test("photoEvents names no event when an album holds exactly half of its photos", () => {
  const mixed = Array.from({ length: 6 }, (_, index) =>
    photoEventsTestAt({
      day: "2026-05-20",
      index,
      overrides: index < 3 ? { folderId: "trip" } : {},
    }),
  );
  const photos = [
    ...photoEventsTestDay({ day: "2026-05-01", count: 1 }),
    ...photoEventsTestDay({ day: "2026-05-02", count: 1 }),
    ...photoEventsTestDay({ day: "2026-05-03", count: 1 }),
    ...mixed,
  ];
  expect(photoEventsTestRun(photos)).toEqual([
    {
      first: "2026-05-20",
      last: "2026-05-20",
      photos: photoEventsTestIds({ day: "2026-05-20", count: 6 }),
      cover: { photo: "2026-05-20-5", pictureUrl: "http://127.0.0.1/2026-05-20-5.jpg" },
      name: undefined,
    },
  ]);
});

test("photoEvents names an album whose dated photos span exactly 45 days, both ends counted", () => {
  const photos = [
    photoEventsTestAt({ day: "2026-05-01", index: 0, overrides: { folderId: "trip" } }),
    ...photoEventsTestDay({ day: "2026-06-01", count: 1 }),
    ...photoEventsTestDay({ day: "2026-06-02", count: 1 }),
    ...photoEventsTestDay({ day: "2026-06-03", count: 1 }),
    ...photoEventsTestDay({ day: "2026-06-14", count: 6 }).map((photo) => ({
      ...photo,
      folderId: "trip",
    })),
  ];
  expect(photoEventsTestRun(photos)).toEqual([
    {
      first: "2026-06-14",
      last: "2026-06-14",
      photos: photoEventsTestIds({ day: "2026-06-14", count: 6 }),
      cover: { photo: "2026-06-14-5", pictureUrl: "http://127.0.0.1/2026-06-14-5.jpg" },
      name: "Trip",
    },
  ]);
});

test("photoEvents names no album whose dated photos span 46 days", () => {
  const photos = [
    photoEventsTestAt({ day: "2026-04-30", index: 0, overrides: { folderId: "trip" } }),
    ...photoEventsTestDay({ day: "2026-05-01", count: 1 }),
    ...photoEventsTestDay({ day: "2026-05-02", count: 1 }),
    ...photoEventsTestDay({ day: "2026-05-03", count: 1 }),
    ...photoEventsTestDay({ day: "2026-06-14", count: 6 }).map((photo) => ({
      ...photo,
      folderId: "trip",
    })),
  ];
  expect(photoEventsTestRun(photos)).toEqual([
    {
      first: "2026-06-14",
      last: "2026-06-14",
      photos: photoEventsTestIds({ day: "2026-06-14", count: 6 }),
      cover: { photo: "2026-06-14-5", pictureUrl: "http://127.0.0.1/2026-06-14-5.jpg" },
      name: undefined,
    },
  ]);
});

test("photoEvents takes the cover from the naming album, newest first, ignoring isOnCard", () => {
  const pictureless: Partial<Photo> = {
    thumbUrl: undefined,
    original: { v: 1, format: "jpeg", bytes: 1, hdr: "no" },
  };
  const album = [0, 1, 2, 3, 4, 5].map((index) =>
    photoEventsTestAt({
      day: "2026-05-20",
      index,
      overrides: {
        folderId: "trip",
        ...(index === 0 ? { isOnCard: true } : {}),
        ...(index === 5 ? pictureless : {}),
      },
    }),
  );
  const other = photoEventsTestPhoto({
    id: "other",
    takenAt: "2026-05-20T11:00:00",
    thumbUrl: "http://127.0.0.1/other.jpg",
  });
  const photos = [
    ...photoEventsTestDay({ day: "2026-05-01", count: 1 }),
    ...photoEventsTestDay({ day: "2026-05-02", count: 1 }),
    ...photoEventsTestDay({ day: "2026-05-03", count: 1 }),
    ...album,
    other,
  ];
  expect(photoEventsTestRun(photos)).toEqual([
    {
      first: "2026-05-20",
      last: "2026-05-20",
      photos: ["other", ...photoEventsTestIds({ day: "2026-05-20", count: 6 })],
      cover: { photo: "2026-05-20-4", pictureUrl: "http://127.0.0.1/2026-05-20-4.jpg" },
      name: "Trip",
    },
  ]);
});

test("eventBars gives no bar to an event of one day", () => {
  const events = [photoEventsTestEvent({ first: "2026-08-08", last: "2026-08-08" })];
  expect(photoEventsTestBars({ events, day: "2026-08-01" })).toEqual([]);
});

test("eventBars cuts a bar at each week row's end", () => {
  // August 2026: the 1st is a Saturday, so with weeks from Monday the rows end on the 2nd, 9th, 16th, 23rd and 30th.
  const events = [photoEventsTestEvent({ first: "2026-08-07", last: "2026-08-20" })];
  expect(photoEventsTestBars({ events, day: "2026-08-01" })).toEqual([
    { day: "2026-08-07", span: 3, isStart: true, isEnd: false },
    { day: "2026-08-10", span: 7, isStart: false, isEnd: false },
    { day: "2026-08-17", span: 4, isStart: false, isEnd: true },
  ]);
});

test("eventBars starts a bar on the 1st for an event from an earlier month, and ends one on its last day", () => {
  const events = [photoEventsTestEvent({ first: "2026-07-29", last: "2026-08-03" })];
  expect({
    july: photoEventsTestBars({ events, day: "2026-07-01" }),
    august: photoEventsTestBars({ events, day: "2026-08-01" }),
  }).toEqual({
    july: [{ day: "2026-07-29", span: 3, isStart: true, isEnd: false }],
    august: [
      { day: "2026-08-01", span: 2, isStart: false, isEnd: false },
      { day: "2026-08-03", span: 1, isStart: false, isEnd: true },
    ],
  });
});

test("eventBars carries an event over a year's end, bar by bar", () => {
  const events = [photoEventsTestEvent({ first: "2026-12-30", last: "2027-01-02" })];
  expect({
    december: photoEventsTestBars({ events, day: "2026-12-01" }),
    january: photoEventsTestBars({ events, day: "2027-01-01" }),
  }).toEqual({
    december: [{ day: "2026-12-30", span: 2, isStart: true, isEnd: false }],
    january: [{ day: "2027-01-01", span: 2, isStart: false, isEnd: true }],
  });
});

test("eventBars carries an event over a leap February 29, bar by bar", () => {
  const events = [photoEventsTestEvent({ first: "2028-02-27", last: "2028-03-01" })];
  expect({
    february: photoEventsTestBars({ events, day: "2028-02-01" }),
    march: photoEventsTestBars({ events, day: "2028-03-01" }),
  }).toEqual({
    february: [
      { day: "2028-02-27", span: 1, isStart: true, isEnd: false },
      { day: "2028-02-28", span: 2, isStart: false, isEnd: false },
    ],
    march: [{ day: "2028-03-01", span: 1, isStart: false, isEnd: true }],
  });
});

test("eventDates gives one day as a single date", () => {
  expect(eventDates({ first: "2026-07-08", last: "2026-07-08" })).toBe("8 Jul");
});

test("eventDates gives an event within a month as a range of days", () => {
  expect(eventDates({ first: "2026-07-08", last: "2026-07-15" })).toBe("8–15 Jul");
});

test("eventDates gives an event over a month's end both months", () => {
  expect(eventDates({ first: "2026-07-28", last: "2026-08-03" })).toBe("28 Jul – 3 Aug");
});

test("eventDates gives an event over a year's end both dates", () => {
  expect(eventDates({ first: "2026-12-30", last: "2027-01-02" })).toBe("30 Dec – 2 Jan");
});

test("photoEvents finds a trip that most days of the library belong to", () => {
  const trip = ["2026-07-01", "2026-07-02", "2026-07-03"];
  const photos = [
    ...photoEventsTestDay({ day: "2026-05-01", count: 1 }),
    ...trip.flatMap((day) => photoEventsTestDay({ day, count: 40 })),
  ];
  const found = photoEventsTestRun(photos).map(({ first, last }) => [first, last]);
  expect(found).toEqual([["2026-07-01", "2026-07-03"]]);
});

test("photoEvents joins the busy days of one album's trip over its quiet ones", () => {
  const counts = [30, 4, 5, 25, 3, 4, 28];
  const trip = counts.flatMap((count, index) =>
    Array.from({ length: count }, (_, at) =>
      photoEventsTestAt({
        day: `2026-07-1${index}`,
        index: at,
        overrides: { folderId: "trip" },
      }),
    ),
  );
  const quiet = ["01", "02", "03", "04", "05", "06", "07", "08"].flatMap((date) =>
    photoEventsTestDay({ day: `2026-05-${date}`, count: 1 }),
  );
  const found = photoEventsTestRun([...trip, ...quiet]).map(({ first, last, name }) => [
    first,
    last,
    name,
  ]);
  expect(found).toEqual([["2026-07-10", "2026-07-16", "Trip"]]);
});

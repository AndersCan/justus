import type { Photo } from "@justus/core";
import { expect, test } from "vite-plus/test";
import { calendarMonths, calendarYears, dayOf, photoDays, weekStartOf } from "./photo-days";

function photoDaysTestPhoto(overrides: Partial<Photo>): Photo {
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

/** A photo with no small picture: only its original is stored. */
function photoDaysTestPictureless(overrides: Partial<Photo>): Photo {
  return photoDaysTestPhoto({
    ...overrides,
    original: { v: 1, format: "jpeg", bytes: 1, hdr: "no" },
  });
}

function photoDaysTestDay(takenAt: string): ReturnType<typeof photoDays> {
  return photoDays([photoDaysTestPhoto({ id: takenAt, takenAt })]);
}

interface PhotoDaysTestBlanksOptions {
  weekStart: number;
}

function photoDaysTestBlanks(
  days: ReturnType<typeof photoDays>,
  options: PhotoDaysTestBlanksOptions,
): number | undefined {
  return calendarMonths(days, options)[0]?.blanks;
}

const localAddedAt = new Date(2026, 7, 3, 12).getTime();

test("dayOf keeps the camera's own clock when the photo has no offset", () => {
  expect(dayOf({ takenAt: "2026-08-15T23:30:00", addedAt: localAddedAt })).toBe("2026-08-15");
});

test("dayOf uses this phone's date for a time with an offset, as a video has: 30 min past midnight here", () => {
  const utc = new Date(2026, 7, 16, 0, 30).toISOString();
  expect(dayOf({ takenAt: utc, addedAt: localAddedAt })).toBe("2026-08-16");
});

test("dayOf uses this phone's date for a time with an offset: 30 min before midnight here", () => {
  const utc = new Date(2026, 7, 15, 23, 30).toISOString();
  expect(dayOf({ takenAt: utc, addedAt: localAddedAt })).toBe("2026-08-15");
});

test("dayOf keeps a leap February 29", () => {
  expect(dayOf({ takenAt: "2028-02-29T10:00:00", addedAt: localAddedAt })).toBe("2028-02-29");
});

test("dayOf uses the local date of addedAt when takenAt is unset", () => {
  expect(dayOf({ addedAt: localAddedAt })).toBe("2026-08-03");
});

test("dayOf uses the local date of addedAt when takenAt cannot be read", () => {
  expect(dayOf({ takenAt: "not a date", addedAt: localAddedAt })).toBe("2026-08-03");
});

test("photoDays returns no days for no photos", () => {
  expect(photoDays([])).toEqual([]);
});

test("photoDays lists days newest first, one entry per day that has a photo", () => {
  const older = photoDaysTestPhoto({ id: "older", takenAt: "2028-02-29T10:00:00" });
  const first = photoDaysTestPhoto({ id: "first", takenAt: "2028-03-01T09:00:00" });
  const second = photoDaysTestPhoto({ id: "second", takenAt: "2028-03-01T18:00:00" });
  const days = photoDays([older, first, second]);
  expect(days.map((photoDay) => [photoDay.day, photoDay.photos.map((p) => p.id)])).toEqual([
    ["2028-03-01", ["second", "first"]],
    ["2028-02-29", ["older"]],
  ]);
});

test("photoDays keeps the given order of photos with equal taken times", () => {
  const x = photoDaysTestPhoto({ id: "x", takenAt: "2026-08-15T10:00:00" });
  const y = photoDaysTestPhoto({ id: "y", takenAt: "2026-08-15T12:00:00" });
  const z = photoDaysTestPhoto({ id: "z", takenAt: "2026-08-15T10:00:00" });
  const days = photoDays([x, y, z]);
  expect(days.map((photoDay) => photoDay.photos.map((p) => p.id))).toEqual([["y", "x", "z"]]);
});

test("photoDays takes the cover from the newest photo with a small picture", () => {
  const newest = photoDaysTestPictureless({ id: "newest", takenAt: "2026-08-15T12:00:00" });
  const older = photoDaysTestPhoto({
    id: "older",
    takenAt: "2026-08-15T10:00:00",
    thumbUrl: "http://127.0.0.1/older-thumb.jpg",
  });
  const days = photoDays([newest, older]);
  expect(days.map((photoDay) => photoDay.cover)).toStrictEqual([
    { photo: older, pictureUrl: "http://127.0.0.1/older-thumb.jpg" },
  ]);
});

test("photoDays ignores isOnCard when it picks the cover", () => {
  const newest = photoDaysTestPhoto({
    id: "newest",
    takenAt: "2026-08-15T12:00:00",
    thumbUrl: "http://127.0.0.1/newest-thumb.jpg",
  });
  const marked = photoDaysTestPhoto({
    id: "marked",
    takenAt: "2026-08-15T10:00:00",
    thumbUrl: "http://127.0.0.1/marked-thumb.jpg",
    isOnCard: true,
  });
  const days = photoDays([newest, marked]);
  expect(days.map((photoDay) => photoDay.cover)).toStrictEqual([
    { photo: newest, pictureUrl: "http://127.0.0.1/newest-thumb.jpg" },
  ]);
});

test("photoDays has no cover when no photo of the day has a small picture", () => {
  const days = photoDays([
    photoDaysTestPictureless({ id: "only", takenAt: "2026-08-15T12:00:00" }),
  ]);
  expect(days.map((photoDay) => photoDay.cover)).toEqual([undefined]);
});

test("photoDays marks a day as added only when every photo lacks a taken date", () => {
  const added = photoDaysTestPhoto({ id: "added", addedAt: localAddedAt });
  const unreadable = photoDaysTestPhoto({
    id: "unreadable",
    takenAt: "not a date",
    addedAt: localAddedAt,
  });
  const taken = photoDaysTestPhoto({ id: "taken", takenAt: "2026-08-15T10:00:00" });
  const mixed = photoDaysTestPhoto({ id: "mixed", takenAt: "2026-08-15T11:00:00" });
  const days = photoDays([added, unreadable, taken, mixed]);
  expect(days.map((photoDay) => [photoDay.day, photoDay.isAddedDay])).toEqual([
    ["2026-08-15", false],
    ["2026-08-03", true],
  ]);
});

test("photoDays does not change the given array or its photos", () => {
  const photos = [
    photoDaysTestPhoto({ id: "a", takenAt: "2026-08-15T10:00:00", isOnCard: true }),
    photoDaysTestPictureless({ id: "b", takenAt: "2026-08-15T12:00:00" }),
  ];
  const before = structuredClone(photos);
  photoDays(photos);
  expect(photos).toStrictEqual(before);
});

test("calendarMonths returns no months for no days", () => {
  expect(calendarMonths([], { weekStart: 1 })).toEqual([]);
});

test("calendarMonths lists months newest first and leaves out months without photos", () => {
  const days = [
    ...photoDaysTestDay("2026-01-10T10:00:00"),
    ...photoDaysTestDay("2026-03-05T10:00:00"),
  ];
  const months = calendarMonths(days, { weekStart: 1 });
  expect(months.map((month) => month.label)).toEqual(["March 2026", "January 2026"]);
});

test("calendarMonths gives every date of a leap February, with the photos of its days", () => {
  const months = calendarMonths(photoDaysTestDay("2028-02-29T10:00:00"), { weekStart: 1 });
  expect(
    months.map((month) => ({
      label: month.label,
      blanks: month.blanks,
      count: month.count,
      length: month.days.length,
      first: month.days[0],
      last: month.days[28],
    })),
  ).toEqual([
    {
      label: "February 2028",
      blanks: 1,
      count: 1,
      length: 29,
      first: { day: "2028-02-01", date: 1, photos: undefined },
      last: { day: "2028-02-29", date: 29, photos: photoDaysTestDay("2028-02-29T10:00:00")[0] },
    },
  ]);
});

test("calendarMonths counts blanks from weekStart to the weekday of the 1st", () => {
  // 2026-07-01 is a Wednesday.
  const days = photoDaysTestDay("2026-07-15T10:00:00");
  expect({
    monday: photoDaysTestBlanks(days, { weekStart: 1 }),
    sunday: photoDaysTestBlanks(days, { weekStart: 0 }),
  }).toEqual({
    monday: 2,
    sunday: 3,
  });
});

test("calendarMonths has no blanks when the 1st is the first day of the week", () => {
  // 2026-02-01 is a Sunday.
  const days = photoDaysTestDay("2026-02-10T10:00:00");
  expect({
    sunday: photoDaysTestBlanks(days, { weekStart: 0 }),
    monday: photoDaysTestBlanks(days, { weekStart: 1 }),
  }).toEqual({
    sunday: 0,
    monday: 6,
  });
});

test("calendarMonths keeps the last evening of a month in it", () => {
  const days = photoDaysTestDay("2026-08-31T23:30:00");
  const [august] = calendarMonths(days, { weekStart: 1 });
  expect({ length: august?.days.length, last: august?.days[30] }).toEqual({
    length: 31,
    last: { day: "2026-08-31", date: 31, photos: photoDaysTestDay("2026-08-31T23:30:00")[0] },
  });
});

test("calendarMonths counts every photo of the month", () => {
  const days = photoDays([
    photoDaysTestPhoto({ id: "a", takenAt: "2026-08-15T10:00:00" }),
    photoDaysTestPhoto({ id: "b", takenAt: "2026-08-15T11:00:00" }),
    photoDaysTestPhoto({ id: "c", takenAt: "2026-08-20T11:00:00" }),
  ]);
  const [august] = calendarMonths(days, { weekStart: 1 });
  expect(august?.count).toBe(3);
});

test("weekStartOf reads the first day of the week of a language tag, Sunday as 0", () => {
  expect({
    us: weekStartOf("en-US"),
    norway: weekStartOf("nb-NO"),
    egypt: weekStartOf("ar-EG"),
  }).toEqual({
    us: 0,
    norway: 1,
    egypt: 6,
  });
});

test("weekStartOf falls back to Monday for a tag that is not valid", () => {
  expect(weekStartOf("not a tag")).toBe(1);
});

test("calendarYears lists the years newest first, from the oldest photo's month to the newest's", () => {
  const taken = ["2026-02-03T10:00:00", "2025-07-01T10:00:00", "2024-11-30T10:00:00"];
  const days = photoDays(taken.map((takenAt) => photoDaysTestPhoto({ id: takenAt, takenAt })));
  const years = calendarYears(days, { weekStart: 1 });
  const seen = years.map(({ year, months, count }) => [year, count, months.map(({ key }) => key)]);
  const all2025 = ["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12"];
  expect(seen).toEqual([
    [2026, 1, ["2026-01", "2026-02"]],
    [2025, 1, all2025.map((month) => `2025-${month}`)],
    [2024, 1, ["2024-11", "2024-12"]],
  ]);
});

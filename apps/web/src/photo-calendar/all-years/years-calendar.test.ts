// @vitest-environment happy-dom
import type { Photo } from "@justus/core";
import { render } from "lit-html";
import { beforeEach, expect, test } from "vite-plus/test";

import { photoKey } from "../../machines/gallery-machine";
import { type MonthRange, photoDays, shownPhoto } from "../photo-days";
import { forgetColors, learnColors } from "./day-colors";
import { yearsCalendar, type YearsCalendarOptions } from "./years-calendar";

interface MountOptions {
  weekStart?: number;
  pickedMonths?: MonthRange;
  openYear?: YearsCalendarOptions["openYear"];
}

interface QueryOptions {
  selector: string;
}

interface PhotoOnOptions {
  index: number;
}

interface PhotosOnOptions {
  count: number;
}

function photoOn(day: string, options: PhotoOnOptions): Photo {
  const id = `${day}-${options.index}`;
  return {
    id,
    url: `/full/${id}`,
    name: `${id}.jpg`,
    mime: "image/jpeg",
    size: 1,
    addedAt: 0,
    takenAt: `${day}T10:00:00`,
    thumbUrl: `/t/${id}`,
    member: { key: "me", name: "Me" },
  };
}

/** `count` photos taken on `day` at ten, each with a small picture. */
function photosOn(day: string, options: PhotosOnOptions): Photo[] {
  return Array.from({ length: options.count }, (_, index) => photoOn(day, { index }));
}

function mount(photos: readonly Photo[], options: MountOptions = {}): HTMLElement {
  const host = document.createElement("div");
  render(
    yearsCalendar(photos, {
      weekStart: options.weekStart ?? 1,
      albumNames: new Map(),
      pickedMonths: options.pickedMonths,
      openDay: () => undefined,
      openYear: options.openYear ?? (() => undefined),
    }),
    host,
  );
  return host;
}

function query<E extends Element>(host: ParentNode, options: QueryOptions): E {
  const found = host.querySelector<E>(options.selector);
  if (!found) throw new Error(`no ${options.selector}`);
  return found;
}

beforeEach(() => {
  localStorage.clear();
  forgetColors();
});

test("the years are sections, newest first, each with its photo count", () => {
  const host = mount([
    ...photosOn("2023-07-04", { count: 1 }),
    ...photosOn("2024-02-29", { count: 1 }),
    ...photosOn("2024-12-31", { count: 2 }),
    ...photosOn("2025-03-02", { count: 3 }),
  ]);
  const years = [...host.querySelectorAll("section h2 button")].map((button) => {
    const [year, count] = [...button.querySelectorAll("span")].map((span) => span.textContent);
    return { year, count };
  });
  expect(years).toEqual([
    { year: "2025", count: "3" },
    { year: "2024", count: "3" },
    { year: "2023", count: "1" },
  ]);
});

test("a day's column and row follow the week start, for 1 January, 29 February and 31 December 2024", () => {
  const days = ["2024-01-01", "2024-02-29", "2024-12-31"];
  const photos = days.flatMap((day) => photosOn(day, { count: 1 }));
  const found = [0, 1, 6].flatMap((weekStart) => {
    const host = mount(photos, { weekStart });
    return days.map((day) => {
      const tile = query<HTMLElement>(host, { selector: `span[data-day="${day}"]` });
      return {
        weekStart,
        day,
        column: tile.style.gridColumnStart,
        row: tile.style.gridRowStart,
      };
    });
  });
  expect(found).toEqual([
    { weekStart: 0, day: "2024-01-01", column: "1", row: "2" },
    { weekStart: 0, day: "2024-02-29", column: "9", row: "5" },
    { weekStart: 0, day: "2024-12-31", column: "53", row: "3" },
    { weekStart: 1, day: "2024-01-01", column: "1", row: "1" },
    { weekStart: 1, day: "2024-02-29", column: "9", row: "4" },
    { weekStart: 1, day: "2024-12-31", column: "53", row: "2" },
    { weekStart: 6, day: "2024-01-01", column: "1", row: "3" },
    { weekStart: 6, day: "2024-02-29", column: "9", row: "6" },
    { weekStart: 6, day: "2024-12-31", column: "53", row: "4" },
  ]);
});

test("days of months outside the picked months are unpicked; the picked ones are not", () => {
  const photos = [...photosOn("2024-02-29", { count: 1 }), ...photosOn("2024-06-10", { count: 1 })];
  const host = mount(photos, { pickedMonths: { from: 5, to: 7 } });
  function unpicked(day: string): boolean {
    const tile = query<HTMLElement>(host, { selector: `span[data-day="${day}"]` });
    return tile.closest("[data-unpicked]") !== null;
  }
  expect({ february: unpicked("2024-02-29"), june: unpicked("2024-06-10") }).toEqual({
    february: true,
    june: false,
  });
});

test("with no picked months, no day is unpicked", () => {
  const host = mount(photosOn("2024-02-29", { count: 1 }));
  expect(host.querySelector("[data-unpicked]")).toBeNull();
});

test("a day whose color is known is painted in that color", async () => {
  const photo = { ...photoOn("2024-02-29", { index: 0 }), mine: true };
  await learnColors([{ photo, pictureUrl: "/picture" }], {
    signal: new AbortController().signal,
    onLearned: () => undefined,
    readColor: () => Promise.resolve("#a1b2c3"),
  });
  const host = mount(photosOn("2024-02-29", { count: 1 }));
  const tile = query<HTMLElement>(host, { selector: 'span[data-day="2024-02-29"]' });
  expect(tile.style.backgroundColor).toBe("#a1b2c3");
});

test("a day carries its date, and its shown photo's key as tile and motion key", () => {
  const photos = photosOn("2024-02-29", { count: 2 });
  const day = photoDays(photos)[0];
  const shown = day === undefined ? undefined : shownPhoto(day);
  const key = shown === undefined ? "" : photoKey(shown);
  const host = mount(photos);
  const tile = query<HTMLElement>(host, { selector: 'span[data-day="2024-02-29"]' });
  expect({
    day: tile.dataset.day,
    tile: tile.dataset.photoTile,
    motion: tile.dataset.motionKey,
  }).toEqual({ day: "2024-02-29", tile: key, motion: key });
});

test("pressing a year's heading button opens that year once, with the button", () => {
  const calls: Array<[string, HTMLElement]> = [];
  const host = mount(
    [...photosOn("2024-02-29", { count: 1 }), ...photosOn("2025-03-02", { count: 1 })],
    {
      openYear: (year, pressed) => calls.push([year, pressed]),
    },
  );
  const button = query<HTMLElement>(host, { selector: 'h2[data-motion-key="group:2024"] button' });
  button.click();
  expect(calls.map(([year, pressed]) => ({ year, isButton: pressed === button }))).toEqual([
    { year: "2024", isButton: true },
  ]);
});

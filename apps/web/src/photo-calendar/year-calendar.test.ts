// @vitest-environment happy-dom
import type { Photo } from "@justus/core";
import { render } from "lit-html";
import { expect, test } from "vite-plus/test";

import { photoKey } from "../machines/gallery-machine";
import { countItems, itemsText } from "../utils/items-text";
import { photoDays, shownPhoto } from "./photo-days";
import type { PhotoEvent } from "./photo-events";
import { MOST_EVENTS, yearCalendar, type YearCalendarOptions, yearEvents } from "./year-calendar";

interface PhotoAtOptions {
  takenAt: string;
  /** Whether it has a small picture; without one it has no cover. */
  picture: boolean;
  folderId: string | undefined;
}

interface DayPhotosOptions {
  /** `YYYY-MM-DD`; every photo is taken that day at ten. */
  day: string;
  count: number;
  picture: boolean;
  folderId: string | undefined;
}

interface EventAtOptions {
  count: number;
}

interface MountOptions {
  albumNames?: ReadonlyMap<string, string>;
  openDay?: YearCalendarOptions["openDay"];
  openMonth?: YearCalendarOptions["openMonth"];
}

interface QueryOptions {
  selector: string;
}

const CRETE = new Map([["trip", "Crete"]]);

function photoAt(id: string, options: PhotoAtOptions): Photo {
  const photo: Photo = {
    id,
    url: `/full/${id}`,
    name: `${id}.jpg`,
    mime: "image/jpeg",
    size: 1,
    addedAt: new Date(2026, 0, 1).getTime(),
    takenAt: options.takenAt,
    member: { key: "me", name: "Me" },
  };
  if (options.picture) photo.thumbUrl = `/t/${id}`;
  else photo.original = { v: 1, format: "other", bytes: 1, hdr: "no" };
  if (options.folderId !== undefined) photo.folderId = options.folderId;
  return photo;
}

function dayPhotos(options: DayPhotosOptions): Photo[] {
  return Array.from({ length: options.count }, (_, index) =>
    photoAt(`${options.day}-${index}`, {
      takenAt: `${options.day}T10:00:00`,
      picture: options.picture,
      folderId: options.folderId,
    }),
  );
}

/** Quiet days in January, a busy trip in August, and one photo in 2025. */
function library(busyPicture: boolean): Photo[] {
  const quiet = { picture: false, folderId: undefined };
  const trip = { picture: busyPicture, folderId: "trip" };
  return [
    ...dayPhotos({ ...quiet, day: "2026-01-05", count: 1 }),
    ...dayPhotos({ ...quiet, day: "2026-01-06", count: 1 }),
    ...dayPhotos({ ...quiet, day: "2026-01-07", count: 1 }),
    ...dayPhotos({ ...trip, day: "2026-08-12", count: 6 }),
    ...dayPhotos({ ...trip, day: "2026-08-13", count: 6 }),
    ...dayPhotos({ ...trip, day: "2026-08-14", count: 6 }),
    ...dayPhotos({ picture: true, folderId: undefined, day: "2025-03-02", count: 1 }),
  ];
}

function mount(photos: readonly Photo[], options: MountOptions = {}): HTMLElement {
  const host = document.createElement("div");
  render(
    yearCalendar(photos, {
      weekStart: 1,
      albumNames: options.albumNames ?? CRETE,
      openDay: options.openDay ?? (() => undefined),
      openMonth: options.openMonth ?? (() => undefined),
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

function attributesOf(element: Element): Record<string, string> {
  return Object.fromEntries([...element.attributes].map((attr) => [attr.name, attr.value]));
}

function eventAt(first: string, options: EventAtOptions): PhotoEvent {
  const photos = dayPhotos({
    picture: false,
    folderId: undefined,
    day: first,
    count: options.count,
  });
  return { first, last: first, photos, cover: undefined, name: undefined };
}

test("the years are sections under one root, newest first", () => {
  const host = mount(library(true));
  expect(host.firstElementChild?.className).toBe("space-y-10");
  const groups = [...host.querySelectorAll("section h2")].map((heading) =>
    heading.getAttribute("data-photo-group"),
  );
  expect(groups).toEqual(["2026", "2025"]);
});

test("a year's heading carries its keys, class and photo count", () => {
  const host = mount(library(true));
  const heading = query<HTMLElement>(host, { selector: 'h2[data-photo-group="2026"]' });
  expect(attributesOf(heading)).toMatchObject({
    "data-motion-key": "group:2026",
    "data-photo-group": "2026",
    tabindex: "-1",
    class: "mb-3 flex items-baseline gap-2 text-2xl font-bold text-fg outline-none",
  });
  expect(query(heading, { selector: "span" }).textContent).toBe("2026");
  expect(query(heading, { selector: "span.text-xs" }).textContent).toBe("21");
});

test("a year without events has no events row", () => {
  const host = mount(library(true));
  const sections = [...host.querySelectorAll("section")];
  expect(sections[1]?.querySelector("div.max-w-2xl")).toBeNull();
  expect(sections[0]?.querySelector("div.max-w-2xl")).not.toBeNull();
});

test("yearEvents keeps the most photos of the year, ties to the earlier, in date order", () => {
  const events = [
    eventAt("2026-01-10", { count: 5 }),
    eventAt("2026-02-01", { count: 9 }),
    eventAt("2026-03-01", { count: 9 }),
    eventAt("2026-04-01", { count: 2 }),
    eventAt("2026-05-01", { count: 7 }),
    eventAt("2025-06-01", { count: 50 }),
  ];
  const shown = yearEvents(events, { year: 2026 }).map((event) => event.first);
  expect(shown).toEqual(["2026-01-10", "2026-02-01", "2026-03-01", "2026-05-01"]);
  expect(shown).toHaveLength(MOST_EVENTS);
  expect(yearEvents(events, { year: 2024 })).toEqual([]);
});

test("an event button carries its first day, name, dates, picture and spoken label", () => {
  const host = mount(library(true));
  const button = query<HTMLElement>(host, { selector: 'button[data-event="2026-08-12"]' });
  expect(button.getAttribute("aria-label")).toBe("Crete, 12–14 Aug, 18 photos");
  const lines = [...button.querySelectorAll("span.truncate")].map((line) => line.textContent);
  expect(lines).toEqual(["Crete", "12–14 Aug"]);
  const picture = query<HTMLImageElement>(button, { selector: "img" });
  expect(picture.getAttribute("alt")).toBe("");
  expect(picture.getAttribute("loading")).toBe("lazy");
});

test("an event without a name shows its dates, then its photos", () => {
  const host = mount(library(true), { albumNames: new Map() });
  const button = query<HTMLElement>(host, { selector: 'button[data-event="2026-08-12"]' });
  const counted = itemsText(countItems(library(true).slice(3, 21)));
  expect(button.getAttribute("aria-label")).toBe(`12–14 Aug, ${counted}`);
  const lines = [...button.querySelectorAll("span.truncate")].map((line) => line.textContent);
  expect(lines).toEqual(["12–14 Aug", counted]);
});

test("an event without a cover keeps an empty box of the same look", () => {
  const host = mount(library(false));
  const button = query<HTMLElement>(host, { selector: 'button[data-event="2026-08-12"]' });
  expect(button.querySelector("img")).toBeNull();
  const box = query<HTMLElement>(button, { selector: 'span[aria-hidden="true"]' });
  expect(box.className).toBe("block aspect-[5/4] w-full rounded-lg bg-subtle object-cover");
});

test("pressing an event opens its last day once, with its button", () => {
  const calls: Array<[string, HTMLElement]> = [];
  const host = mount(library(true), {
    openDay: (day, pressed) => calls.push([day, pressed]),
  });
  const button = query<HTMLElement>(host, { selector: 'button[data-event="2026-08-12"]' });
  button.click();
  expect(calls).toHaveLength(1);
  expect(calls[0]?.[0]).toBe("2026-08-14");
  expect(calls[0]?.[1]).toBe(button);
});

test("a month with photos is a button keyed by its month; one without is an aria-hidden div", () => {
  const host = mount(library(true));
  const august = query<HTMLElement>(host, { selector: 'button[data-month="2026-08"]' });
  expect(august.getAttribute("aria-label")).toBe("August 2026, 18 photos");
  expect(august.className).toBe("ui-focus block w-full self-start rounded-md p-0 text-left");
  const february = query<HTMLElement>(host, {
    selector: '[data-motion-key="group:February 2026"]',
  }).parentElement;
  expect(february?.tagName).toBe("DIV");
  expect(february?.getAttribute("aria-hidden")).toBe("true");
  expect(host.querySelector('[data-month="2026-02"]')).toBeNull();
});

test("a month shows its name, blank squares, then one square a day", () => {
  const host = mount(library(true));
  const august = query<HTMLElement>(host, { selector: 'button[data-month="2026-08"]' });
  expect(query(august, { selector: '[data-motion-key="group:August 2026"]' }).textContent).toBe(
    "August",
  );
  const grid = query<HTMLElement>(august, { selector: "span.grid-cols-7" });
  // 1 August 2026 is a Saturday: five blanks on a Monday-first grid.
  expect(grid.children).toHaveLength(36);
  expect(grid.children[4]?.hasAttribute("data-day")).toBe(false);
  expect(grid.children[5]?.hasAttribute("data-day")).toBe(false);
});

test("a day with photos is tiled by its shown photo; a day without has no data attributes", () => {
  const photos = library(true);
  const host = mount(photos);
  const day = photoDays(photos).find((photoDay) => photoDay.day === "2026-08-12");
  const shown = day === undefined ? undefined : shownPhoto(day);
  const tile = query<HTMLElement>(host, { selector: 'span[data-day="2026-08-12"]' });
  expect(tile.getAttribute("data-photo-tile")).toBe(shown && photoKey(shown));
  expect(tile.getAttribute("data-motion-key")).toBe(shown && photoKey(shown));
  expect(query(tile, { selector: "img" }).className).toBe(
    "absolute inset-0 h-full w-full object-cover",
  );
  const empty = query<HTMLElement>(host, { selector: 'span[data-day="2026-01-05"]' });
  expect(empty.querySelector("img")).toBeNull();
  expect(empty.getAttribute("data-photo-tile")).not.toBeNull();
  const blank = query<HTMLElement>(host, { selector: 'button[data-month="2026-08"]' });
  const firstDay = query(blank, { selector: "span.grid-cols-7" }).children[5];
  expect(firstDay?.hasAttribute("data-day")).toBe(false);
  expect(firstDay?.hasAttribute("data-photo-tile")).toBe(false);
});

test("pressing a month opens it once, with its label and its button", () => {
  const calls: Array<[string, HTMLElement]> = [];
  const host = mount(library(true), {
    openMonth: (label, pressed) => calls.push([label, pressed]),
  });
  const august = query<HTMLElement>(host, { selector: 'button[data-month="2026-08"]' });
  august.click();
  expect(calls).toHaveLength(1);
  expect(calls[0]?.[0]).toBe("August 2026");
  expect(calls[0]?.[1]).toBe(august);
});

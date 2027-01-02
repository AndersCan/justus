// @vitest-environment happy-dom
import type { Photo } from "@justus/core";
import { render } from "lit-html";
import { expect, test } from "vite-plus/test";

import { copy } from "../copy/copy";
import { photoKey } from "../machines/gallery-machine";
import { countItems, itemsText } from "../utils/items-text";
import { monthCalendar, type MonthCalendarOptions } from "./month-calendar";
import { photoDays } from "./photo-days";

interface PhotoAtOptions {
  takenAt?: string;
  thumbUrl?: string;
  addedAt?: number;
  /** Stored only as an original, with no thumbnail: no small picture, so no cover. */
  noPicture?: boolean;
}

interface MountOptions {
  weekStart?: number;
  albumNames?: ReadonlyMap<string, string>;
  openDay?: MonthCalendarOptions["openDay"];
}

interface QueryOptions {
  selector: string;
}

function photoAt(id: string, options: PhotoAtOptions): Photo {
  const photo: Photo = {
    id,
    url: `/full/${id}`,
    name: `${id}.jpg`,
    mime: "image/jpeg",
    size: 1,
    addedAt: options.addedAt ?? new Date(2023, 0, 20, 12).getTime(),
    member: { key: "me", name: "Me" },
  };
  if (options.takenAt !== undefined) photo.takenAt = options.takenAt;
  if (options.thumbUrl !== undefined) photo.thumbUrl = options.thumbUrl;
  if (options.noPicture) photo.original = { v: 1, format: "other", bytes: 1, hdr: "no" };
  return photo;
}

function mount(photos: readonly Photo[], options: MountOptions = {}): HTMLElement {
  const host = document.createElement("div");
  const openDay = options.openDay ?? (() => undefined);
  render(
    monthCalendar(photos, {
      weekStart: options.weekStart ?? 1,
      albumNames: options.albumNames ?? new Map(),
      openDay,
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

function squaresOf(host: HTMLElement): Element[] {
  return [...query(host, { selector: "section > div:not([aria-hidden])" }).children].flatMap(
    (week) => [...week.children],
  );
}

interface SquareAtOptions {
  index: number;
}

function squareAt(host: HTMLElement, options: SquareAtOptions): Element {
  const square = squaresOf(host)[options.index];
  if (!square) throw new Error(`no square ${options.index}`);
  return square;
}

const JAN_5 = "2023-01-05T10:00:00";
const JAN_5_PICTURE = { takenAt: JAN_5, thumbUrl: "/t/a" };

test("each month is a section whose heading carries its label, count and group keys", () => {
  const host = mount([
    photoAt("a", JAN_5_PICTURE),
    photoAt("b", { takenAt: "2023-01-06T10:00:00" }),
  ]);
  const heading = query<HTMLElement>(host, { selector: "section h2" });
  expect(attributesOf(heading)).toEqual({
    class: "mb-2 flex items-baseline gap-2 text-sm font-semibold text-fg outline-none",
    "data-motion-key": "group:January 2023",
    "data-photo-group": "January 2023",
    tabindex: "-1",
  });
  expect([...heading.children].map((child) => child.textContent)).toEqual(["January 2023", "2"]);
});

test("the weekday row starts at weekStart, one initial each, hidden from screen readers", () => {
  const host = mount([photoAt("a", { takenAt: JAN_5 })], { weekStart: 1 });
  const row = query<HTMLElement>(host, { selector: "section > div[aria-hidden]" });
  const format = new Intl.DateTimeFormat(undefined, { weekday: "narrow" });
  // 2 January 2023 is a Monday.
  const initials = [2, 3, 4, 5, 6, 7, 1].map((date) => format.format(new Date(2023, 0, date)));
  expect([...row.children].map((child) => child.textContent)).toEqual(initials);
  expect(attributesOf(row)["aria-hidden"]).toBe("true");
});

test("months come newest first", () => {
  const host = mount([
    photoAt("a", { takenAt: JAN_5 }),
    photoAt("b", { takenAt: "2023-03-05T10:00:00" }),
  ]);
  const groups = [...host.querySelectorAll("h2")].map((heading) =>
    heading.getAttribute("data-photo-group"),
  );
  expect(groups).toEqual(["March 2023", "January 2023"]);
});

test("the months grid is one column on a phone, two from sm and three from xl", () => {
  const host = mount([photoAt("a", { takenAt: JAN_5 })]);
  expect(query<HTMLElement>(host, { selector: "div" }).className).toBe(
    "grid grid-cols-1 gap-8 sm:grid-cols-2 xl:grid-cols-3",
  );
});

test("blanks before the 1st are empty and hidden from screen readers", () => {
  // 1 January 2023 is a Sunday, so with weekStart 1 there are six blanks.
  const host = mount([photoAt("a", JAN_5_PICTURE)], { weekStart: 1 });
  const first = squaresOf(host).slice(0, 6);
  const blanks = first.map((blank) => ({
    text: blank.textContent,
    hidden: blank.getAttribute("aria-hidden"),
  }));
  expect(blanks).toEqual(Array.from({ length: 6 }, () => ({ text: "", hidden: "true" })));
  expect(squaresOf(host)).toHaveLength(6 + 31);
});

test("a day without photos is its number on a subtle square, not a button", () => {
  const host = mount([photoAt("a", JAN_5_PICTURE)], { weekStart: 1 });
  const empty = squareAt(host, { index: 6 });
  expect({
    tag: empty.tagName,
    attributes: attributesOf(empty),
    text: empty.textContent,
  }).toEqual({
    tag: "SPAN",
    attributes: {
      class:
        "flex aspect-square items-center justify-center rounded-md bg-subtle text-sm text-muted",
      "aria-hidden": "true",
    },
    text: "1",
  });
});

test("a day with photos is one button showing the cover's picture, its number and its keys", () => {
  const photos = [photoAt("a", JAN_5_PICTURE)];
  const cover = photoDays(photos)[0]?.cover;
  const newest = photos[0];
  expect(cover).toBeDefined();
  if (!newest || !cover) throw new Error("fixture has no cover");
  const host = mount(photos);
  const button = query<HTMLElement>(host, { selector: 'button[data-day="2023-01-05"]' });
  expect(attributesOf(button)).toEqual({
    class: "ui-focus relative block aspect-square w-full overflow-hidden rounded-md bg-subtle p-0",
    type: "button",
    "data-day": "2023-01-05",
    "data-photo-tile": photoKey(newest),
    "data-motion-key": photoKey(newest),
    "aria-label": `January 5, 2023, ${itemsText(countItems(photos))}`,
  });
  expect(attributesOf(query(button, { selector: "img" }))).toEqual({
    class: "absolute inset-0 h-full w-full object-cover",
    src: cover.pictureUrl,
    alt: "",
    loading: "lazy",
    decoding: "sync",
    referrerpolicy: "no-referrer",
  });
  expect(query(button, { selector: "span" }).textContent).toBe("5");
});

test("a day that has no date taken on any photo is named as added and marked by a plus", () => {
  const added = photoAt("a", { addedAt: new Date(2023, 0, 9, 12).getTime(), thumbUrl: "/t/a" });
  const host = mount([added]);
  const button = query<HTMLElement>(host, { selector: 'button[data-day="2023-01-09"]' });
  expect(button.getAttribute("aria-label")).toBe(
    copy("calendar.added_day", { date: "January 9, 2023", items: itemsText(countItems([added])) }),
  );
  const mark = query(button, { selector: "[data-added-day]" });
  expect({ hidden: mark.getAttribute("aria-hidden"), text: mark.textContent }).toEqual({
    hidden: "true",
    text: "+",
  });
});

test("a day with photos but no cover is still a button, its number on a subtle square, keyed by the newest photo", () => {
  const older = photoAt("older", { takenAt: JAN_5, noPicture: true });
  const newer = photoAt("newer", { takenAt: "2023-01-05T18:00:00", noPicture: true });
  expect(photoDays([older, newer])[0]?.cover).toBeUndefined();
  const host = mount([older, newer]);
  const button = query<HTMLElement>(host, { selector: 'button[data-day="2023-01-05"]' });
  expect({
    img: button.querySelector("img") ?? undefined,
    number: query(button, { selector: "span" }).textContent,
    keys: {
      tile: attributesOf(button)["data-photo-tile"],
      motion: attributesOf(button)["data-motion-key"],
    },
  }).toEqual({
    img: undefined,
    number: "5",
    keys: { tile: photoKey(newer), motion: photoKey(newer) },
  });
});

test("a press on a day with photos calls openDay once, with the day and its button", () => {
  const opened: Array<{ day: string; square: HTMLElement }> = [];
  const host = mount([photoAt("a", JAN_5_PICTURE)], {
    openDay: (day, square) => {
      opened.push({ day, square });
    },
  });
  const button = query<HTMLElement>(host, { selector: 'button[data-day="2023-01-05"]' });
  button.click();
  expect(opened).toEqual([{ day: "2023-01-05", square: button }]);
});

test("re-rendering keeps each day's square element", () => {
  const host = document.createElement("div");
  const options: MonthCalendarOptions = {
    weekStart: 1,
    albumNames: new Map(),
    openDay: () => undefined,
  };
  render(monthCalendar([photoAt("a", JAN_5_PICTURE)], options), host);
  const before = query(host, { selector: 'button[data-day="2023-01-05"]' });
  render(
    monthCalendar(
      [photoAt("a", JAN_5_PICTURE), photoAt("b", { takenAt: "2023-01-06T10:00:00" })],
      options,
    ),
    host,
  );
  expect(query(host, { selector: 'button[data-day="2023-01-05"]' })).toBe(before);
});

test("a day whose photo changed gets a new square, the others keep theirs", () => {
  const host = document.createElement("div");
  const options = { weekStart: 1, albumNames: new Map<string, string>(), openDay: () => undefined };
  const first = photoAt("first", { takenAt: "2023-05-03T10:00:00" });
  const other = photoAt("other", { takenAt: "2023-05-04T10:00:00" });
  render(monthCalendar([first, other], options), host);
  const before = [...host.querySelectorAll("button")];
  const newer = photoAt("newer", { takenAt: "2023-05-03T11:00:00" });
  render(monthCalendar([first, other, newer], options), host);
  const after = [...host.querySelectorAll("button")];
  expect(after.map((square, at) => square === before[at])).toEqual([false, true]);
});

test("an event's bar stands under its days, once a week, with its album's name", () => {
  const days = ["2023-05-06", "2023-05-07", "2023-05-08", "2023-05-09"];
  const busy = days.flatMap((day) =>
    Array.from({ length: 7 }, (_, index) => {
      const photo = photoAt(`${day}-${index}`, { takenAt: `${day}T10:0${index}:00` });
      return { ...photo, folderId: "crete" };
    }),
  );
  const quiet = ["11", "12", "13", "14", "15"].map((date) =>
    photoAt(`quiet-${date}`, { takenAt: `2023-06-${date}T10:00:00` }),
  );
  const host = mount([...busy, ...quiet], { albumNames: new Map([["crete", "Crete"]]) });
  const bars = [...host.querySelectorAll<HTMLElement>("[data-event-bar]")];
  const drawn = bars.map(({ textContent, style }) => [
    textContent?.trim(),
    style.gridColumnStart,
    style.gridColumnEnd,
  ]);
  expect(drawn).toEqual([
    ["Crete", "6", "8"],
    ["Crete", "1", "3"],
  ]);
  const week = [...(bars[0]?.parentElement?.children ?? [])];
  expect(week.at(-1)).toBe(bars[0]);
});

import type { Photo } from "@justus/core";
import type { CalendarLook } from "../utils/gallery-density";
import { monthCalendar } from "./month-calendar";
import { openDay } from "./open-day";
import { openMonth } from "./open-month";
import { weekStartOf } from "./photo-days";
import { yearCalendar } from "./year-calendar";

export interface PhotoCalendarOptions {
  look: CalendarLook;
  /** Album names by `folderId`; empty on an album's own page. */
  albumNames: ReadonlyMap<string, string>;
}

/** The photos as the calendar asked for, in this phone's weeks. */
export function photoCalendar(photos: readonly Photo[], options: PhotoCalendarOptions) {
  const { look, albumNames } = options;
  const weekStart = weekStartOf(navigator.language);
  if (look === "year") return yearCalendar(photos, { weekStart, albumNames, openDay, openMonth });
  return monthCalendar(photos, { weekStart, albumNames, openDay });
}

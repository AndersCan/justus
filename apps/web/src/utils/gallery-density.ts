import { keepOnPhone } from "./device-prefs";

/** From the fewest photos in a row to the most: 2, 3 and 5 on a phone. */
const DENSITIES = ["comfortable", "compact", "dense"] as const;

export type Density = (typeof DENSITIES)[number];

/** What a pinch asks for: `bigger` photos, fewer in a row, or `smaller` ones. */
export type GridStep = "bigger" | "smaller";

const STORAGE_KEY = "justus:gallery-density";

const GRID_COLS: Record<Density, string> = {
  comfortable: "grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5",
  compact: "grid-cols-3 sm:grid-cols-4 lg:grid-cols-6 xl:grid-cols-7",
  dense: "grid-cols-5 sm:grid-cols-7 lg:grid-cols-10 xl:grid-cols-12",
};

/** Tailwind grid-column classes for the gallery timeline at a given density. */
export function gridColsFor(density: Density): string {
  return GRID_COLS[density];
}

/** From the closest to the furthest out: months of days, years of months, and all years as strips of days. */
const CALENDAR_LOOKS = ["month", "year", "years"] as const;

export type CalendarLook = (typeof CALENDAR_LOOKS)[number];

/** What the photos can look like, from the closest to the furthest out: a size, or a calendar past the smallest. */
export type PhotoZoom = Density | CalendarLook;

const ZOOMS: readonly PhotoZoom[] = [...DENSITIES, ...CALENDAR_LOOKS];

export function isCalendarLook(zoom: PhotoZoom): zoom is CalendarLook {
  return CALENDAR_LOOKS.some((look) => look === zoom);
}

/** The step that leads from one look to the other. */
export function stepBetween(from: PhotoZoom, next: PhotoZoom): GridStep {
  return ZOOMS.indexOf(next) > ZOOMS.indexOf(from) ? "smaller" : "bigger";
}

/** The look one step from this one; none past either end. */
export function zoomAfter(zoom: PhotoZoom, step: GridStep): PhotoZoom | undefined {
  const at = ZOOMS.indexOf(zoom);
  return ZOOMS[step === "smaller" ? at + 1 : at - 1];
}

/** Read the persisted density preference. Falls back to "comfortable". */
export function readDensity(): Density {
  try {
    if (typeof localStorage === "undefined") return "comfortable";
    const saved = localStorage.getItem(STORAGE_KEY);
    return DENSITIES.find((density) => density === saved) ?? "comfortable";
  } catch {
    return "comfortable";
  }
}

/** Persist the density preference (best-effort; no-op without storage). */
export function writeDensity(density: Density): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(STORAGE_KEY, density);
  } catch {
    // storage unavailable (private mode / non-browser) — ignore
  }
  keepOnPhone({ key: "gallery-density", value: density });
}

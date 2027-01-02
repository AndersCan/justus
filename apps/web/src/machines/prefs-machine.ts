import { Actor, event, state, machine } from "@mantaq/core";
import {
  type CalendarLook,
  type Density,
  isCalendarLook,
  type PhotoZoom,
  readDensity,
  writeDensity,
} from "../utils/gallery-density";
import { readPhotoSort, writePhotoSort } from "../utils/photo-sort";
import type { PhotoSort } from "../utils/photo-scope";
import type { MonthRange } from "../photo-calendar/photo-days";
import { readTheme, writeTheme, type Theme } from "../utils/theme";
import { readTermsAccepted, writeTermsAccepted } from "../utils/terms-accepted";

/** This device's own choices: timeline, grid density and theme. */

type PrefsContext = {
  sort: PhotoSort;
  density: Density;
  /** Zoomed out past the smallest photos. Not saved: the app opens on the photos. */
  calendar?: CalendarLook;
  /** The months that stand out in every year. Not saved. */
  pickedMonths?: MonthRange;
  theme: Theme;
  /** Set once the person agrees to the terms; unset means the terms view shows. */
  termsAccepted?: 1;
};

/** The person changed one or more choices. */
const prefsChanged = event("PREFS_CHANGED")<Partial<PrefsContext>>();

/** Preferences are loaded and can be changed at any time. */
const holdingPreferences = state("holdingPreferences")();

export const prefsMachine = machine("prefs", {
  create: () => {
    return Actor({
      inputs: [prefsChanged],
      internal: [],
      outputs: [],
      states: [holdingPreferences],
      initial: holdingPreferences,
      context: {
        sort: readPhotoSort(),
        density: readDensity(),
        theme: readTheme(),
        termsAccepted: readTermsAccepted(),
      } as PrefsContext,
      setup: (m) => {
        m.any()
          /** The changed choices replace the old ones; the rest stay. */
          .on(prefsChanged, {
            handler: (e, { context }) => {
              context.set({ ...context.get(), ...e.payload });
              return {};
            },
          });
      },
    });
  },
});

export const prefsActor = prefsMachine.create();

/** Each command saves to this device first, then updates what the screens show. */
export const prefs = {
  setSort(sort: PhotoSort) {
    writePhotoSort(sort);
    prefsActor.send(prefsChanged.create({ sort }));
  },
  /** Shows a timeline without saving it; the saved choice comes back on the next start. */
  showSortForNow(sort: PhotoSort) {
    prefsActor.send(prefsChanged.create({ sort }));
  },
  setDensity(density: Density) {
    writeDensity(density);
    prefsActor.send(prefsChanged.create({ density }));
  },
  /** Shows the photos at this size, or as a calendar. A size is saved; the calendar is not. */
  setZoom(zoom: PhotoZoom) {
    if (isCalendarLook(zoom)) {
      prefsActor.send(prefsChanged.create({ calendar: zoom }));
      return;
    }
    prefs.setDensity(zoom);
    prefs.leaveCalendar();
  },
  /** Back to the photos, at the size they had. */
  leaveCalendar() {
    prefsActor.send(prefsChanged.create({ calendar: undefined }));
  },
  /** Lets these months stand out in every year; undefined: all alike again. */
  pickMonths(pickedMonths: MonthRange | undefined) {
    prefsActor.send(prefsChanged.create({ pickedMonths }));
  },
  setTheme(theme: Theme) {
    writeTheme(theme);
    prefsActor.send(prefsChanged.create({ theme }));
  },
  /** The saved theme was read after the page had started without it. One chosen since then stays. */
  themeCameLate(saved: string | undefined) {
    const hasChosenSince = readTheme() !== "system";
    if (hasChosenSince) return;
    if (saved === "light" || saved === "dark") prefs.setTheme(saved);
  },
  /** Agrees to the terms. Returns false when storage refused it; the terms stay up then. */
  acceptTerms(): boolean {
    if (!writeTermsAccepted()) return false;
    prefsActor.send(prefsChanged.create({ termsAccepted: 1 }));
    return true;
  },
};

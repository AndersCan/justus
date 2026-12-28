import { Actor, event, state, machine } from "@mantaq/core";
import { readDensity, writeDensity, type Density } from "../utils/gallery-density";
import { readPhotoSort, writePhotoSort } from "../utils/photo-sort";
import type { PhotoSort } from "../utils/photo-scope";
import { readOriginalsSwitch, writeOriginalsSwitch } from "../utils/originals-switch";
import { readTheme, writeTheme, type Theme } from "../utils/theme";
import { readTermsAccepted, writeTermsAccepted } from "../utils/terms-accepted";

/** This device's own choices: timeline, grid density, theme and whether Originals albums can be made. */

type PrefsContext = {
  sort: PhotoSort;
  density: Density;
  theme: Theme;
  /** New albums can hold originals. An album that holds them works either way. */
  offersOriginals: boolean;
  /** Set once the person agrees to the terms; unset means the terms view shows. */
  termsAccepted?: 1;
};

/** The timeline was switched between date added and date taken. */
const sortChosen = event("SORT_CHOSEN")<{ sort: PhotoSort }>();
/** The photo grid density was changed. */
const densityChosen = event("DENSITY_CHOSEN")<{ density: Density }>();
/** The theme was changed. */
const themeChosen = event("THEME_CHOSEN")<{ theme: Theme }>();
/** The switch for Originals albums was moved. */
const originalsSwitched = event("ORIGINALS_SWITCHED")<{ isOn: boolean }>();
/** The person agreed to the terms. */
const termsAgreed = event("TERMS_AGREED")();

/** Preferences are loaded and can be changed at any time. */
const holdingPreferences = state("holdingPreferences")();

export const prefsMachine = machine("prefs", {
  create: () => {
    return Actor({
      inputs: [sortChosen, densityChosen, themeChosen, originalsSwitched, termsAgreed],
      internal: [],
      outputs: [],
      states: [holdingPreferences],
      initial: holdingPreferences,
      context: {
        sort: readPhotoSort(),
        density: readDensity(),
        theme: readTheme(),
        offersOriginals: readOriginalsSwitch(),
        termsAccepted: readTermsAccepted(),
      } as PrefsContext,
      setup: (m) => {
        m.any()
          /** The timeline choice is remembered. */
          .on(sortChosen, {
            handler: (e, opts) => {
              opts.context.set({ ...opts.context.get(), sort: e.payload.sort });
              return {};
            },
          })
          /** The density choice is remembered. */
          .on(densityChosen, {
            handler: (e, opts) => {
              opts.context.set({ ...opts.context.get(), density: e.payload.density });
              return {};
            },
          })
          /** The theme choice is remembered. */
          .on(themeChosen, {
            handler: (e, opts) => {
              opts.context.set({ ...opts.context.get(), theme: e.payload.theme });
              return {};
            },
          })
          /** The switch is remembered. */
          .on(originalsSwitched, {
            handler: (e, opts) => {
              opts.context.set({ ...opts.context.get(), offersOriginals: e.payload.isOn });
              return {};
            },
          })
          /** Agreeing is kept for the life of the install. */
          .on(termsAgreed, {
            handler: (_e, opts) => {
              opts.context.set({ ...opts.context.get(), termsAccepted: 1 });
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
    prefsActor.send(sortChosen.create({ sort }));
  },
  /** Shows a timeline without saving it; the saved choice comes back on the next start. */
  showSortForNow(sort: PhotoSort) {
    prefsActor.send(sortChosen.create({ sort }));
  },
  setDensity(density: Density) {
    writeDensity(density);
    prefsActor.send(densityChosen.create({ density }));
  },
  setTheme(theme: Theme) {
    writeTheme(theme);
    prefsActor.send(themeChosen.create({ theme }));
  },
  switchOriginals(isOn: boolean) {
    writeOriginalsSwitch(isOn);
    prefsActor.send(originalsSwitched.create({ isOn }));
  },
  /** Agrees to the terms. Returns false when storage refused it; the terms stay up then. */
  acceptTerms(): boolean {
    if (!writeTermsAccepted()) return false;
    prefsActor.send(termsAgreed.create());
    return true;
  },
};

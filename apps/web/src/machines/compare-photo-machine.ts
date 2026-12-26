import { Actor, event, machine, state } from "@mantaq/core";
import {
  type ComparedPhoto,
  loadFromFile,
  loadFromPhone,
  type LoadOutcome,
} from "../compare-photo/load-pair";

/**
 * The page that compares a photo with the smaller copy an album gets: one photo is picked, both
 * versions lie on top of each other, and the person flips between them. Nothing is added to an album.
 */

export type ComparePhotoContext = {
  photo?: ComparedPhoto;
  /** The original is in view; otherwise the album copy. */
  isOriginalShown: boolean;
};

/** Nothing to compare yet, or the picker was closed. */
const noPhotoPicked = state("noPhotoPicked")();
/** The picker is open, or both versions are being read. */
const loadingPhoto = state("loadingPhoto")();
/** Both versions are here. */
const comparing = state("comparing")();
/** The photo could not be opened, or no album copy could be made of it. */
const couldNotLoadPhoto = state("couldNotLoadPhoto")();

/** The person chose to pick a photo. */
const pickStarted = event("PICK_STARTED")();
/** Both versions were read. */
const photoLoaded = event("PHOTO_LOADED")<{ photo: ComparedPhoto }>();
/** The picker was closed without a photo. */
const nothingPicked = event("NOTHING_PICKED")();
/** The photo could not be read. */
const loadFailed = event("LOAD_FAILED")();
/** The person flips to the original or to the album copy. */
const versionShown = event("VERSION_SHOWN")<{ isOriginal: boolean }>();
/** The page was left. */
const pageLeft = event("PAGE_LEFT")();

const startingContext: ComparePhotoContext = { isOriginalShown: false };
const allStates = [noPhotoPicked, loadingPhoto, comparing, couldNotLoadPhoto];

export const comparePhotoMachine = machine("comparePhoto", {
  create: () => {
    return Actor({
      inputs: [pickStarted, photoLoaded, nothingPicked, loadFailed, versionShown, pageLeft],
      internal: [],
      outputs: [],
      states: allStates,
      initial: noPhotoPicked,
      context: startingContext,
      setup: (m) => {
        for (const at of [noPhotoPicked, comparing, couldNotLoadPhoto]) {
          m.state(at)
            /** A photo is being picked; the one before it goes. */
            .on(pickStarted, {
              to: [loadingPhoto],
              handler: (_e, options) => {
                options.context.set(startingContext);
                return { state: loadingPhoto };
              },
            });
        }
        m.state(loadingPhoto)
          /** Both versions are here; the album copy shows first. */
          .on(photoLoaded, {
            to: [comparing],
            handler: (e, options) => {
              options.context.set({ photo: e.payload.photo, isOriginalShown: false });
              return { state: comparing };
            },
          })
          /** The picker closed without a photo. */
          .on(nothingPicked, { to: [noPhotoPicked], handler: () => ({ state: noPhotoPicked }) })
          /** The page says so; the person can pick again. */
          .on(loadFailed, {
            to: [couldNotLoadPhoto],
            handler: () => ({ state: couldNotLoadPhoto }),
          });
        m.state(comparing)
          /** The other version comes into view. */
          .on(versionShown, {
            handler: (e, options) => {
              const isOriginalShown = e.payload.isOriginal;
              options.context.set({ ...options.context.get(), isOriginalShown });
              return {};
            },
          });
        for (const at of allStates) {
          m.state(at)
            /** The page was left: nothing is kept. */
            .on(pageLeft, {
              to: [noPhotoPicked],
              handler: (_e, options) => {
                options.context.set(startingContext);
                return { state: noPhotoPicked };
              },
            });
        }
      },
    });
  },
});

export const comparePhotoActor = comparePhotoMachine.create();

/** What the commands call. Tests replace it with fakes. */
export interface ComparePhotoPort {
  fromPhone(): Promise<LoadOutcome>;
  fromFile(file: File): Promise<LoadOutcome>;
}

function toEvent(outcome: LoadOutcome) {
  if (outcome.kind === "loaded") return photoLoaded.create({ photo: outcome.photo });
  return outcome.kind === "nothingPicked" ? nothingPicked.create() : loadFailed.create();
}

/** Picks through the port and feeds the actor. A photo that arrives after the page was left is not shown. */
export function comparePhotoCommands(actor: typeof comparePhotoActor, port: ComparePhotoPort) {
  let latest = 0;

  return {
    /** Without a file the phone's own picker opens. */
    async pick(file?: File): Promise<void> {
      if (actor.state.name === "loadingPhoto") return;
      latest += 1;
      const asked = latest;
      actor.send(pickStarted.create());
      const outcome = await (file ? port.fromFile(file) : port.fromPhone());
      if (asked === latest) actor.send(toEvent(outcome));
    },

    show(isOriginal: boolean): void {
      actor.send(versionShown.create({ isOriginal }));
    },

    leave(): void {
      latest += 1;
      actor.send(pageLeft.create());
    },
  };
}

export const comparePhoto = comparePhotoCommands(comparePhotoActor, {
  fromPhone: () => loadFromPhone(),
  fromFile: (file) => loadFromFile(file),
});

import { Actor, event, machine, state } from "@mantaq/core";

/**
 * The one photo open in the viewer. Its full copy may be on another phone: until it draws, the small copy
 * stays under a label, and a failed request is asked for again when a phone that has the full copy connects.
 */

/** What the viewer knows about the photo it has open: its id, and how many times the full copy was asked for again. */
export type FullPhotoContext = {
  id: string | undefined;
  retries: number;
};

/** A photo was opened; `isHere` says this phone already has the full copy. */
const photoOpened = event("PHOTO_OPENED")<{ id: string; isHere: boolean }>();
/** The full copy of a photo was drawn. */
const drawn = event("DRAWN")<{ id: string }>();
/** The full copy of a photo could not be loaded. */
const requestLost = event("REQUEST_LOST")<{ id: string }>();
/** The first 500 ms of waiting for the full copy are over. */
const waited = event("WAITED")<{ id: string }>();
/** A phone that has the full copy connected. */
const holderConnected = event("HOLDER_CONNECTED")();
/** The photo was closed. */
const closed = event("CLOSED")();

/** Nothing is open. */
const nothingOpen = state("nothingOpen")();
/** The full copy is here or has been drawn. */
const full = state("full")();
/** The full copy is being asked for; no label yet. */
const gettingFull = state("gettingFull")();
/** The small copy is shown under a label, while the full copy is still awaited. */
const showingSmallCopy = state("showingSmallCopy")();
/** The full copy could not be loaded; the label says whose phone it waits for. */
const requestFailed = state("requestFailed")();

const startingContext: FullPhotoContext = { id: undefined, retries: 0 };
const allStates = [nothingOpen, full, gettingFull, showingSmallCopy, requestFailed];

/** Where the open photo's full copy stands; the machine is named by its states. */
export type FullPhotoState =
  | "nothingOpen"
  | "full"
  | "gettingFull"
  | "showingSmallCopy"
  | "requestFailed";
const stateNames: readonly string[] = [
  "nothingOpen",
  "full",
  "gettingFull",
  "showingSmallCopy",
  "requestFailed",
];

/** Whether a state name read from this machine is one of its states. */
export function isFullPhotoState(value: unknown): value is FullPhotoState {
  return typeof value === "string" && stateNames.includes(value);
}

/** One open photo in the viewer, drawn before any screen: no timer, no DOM. */
export const fullPhotoMachine = machine("fullPhoto", {
  create: () => {
    return Actor({
      inputs: [photoOpened, drawn, requestLost, waited, holderConnected, closed],
      internal: [],
      outputs: [],
      states: allStates,
      initial: nothingOpen,
      context: startingContext,
      setup: (m) => {
        for (const at of allStates) {
          m.state(at)
            /** A photo opens: full at once when this phone has it, else its full copy is asked for. */
            .on(photoOpened, {
              to: [full, gettingFull],
              handler: (e, options) => {
                options.context.set({ id: e.payload.id, retries: 0 });
                return { state: e.payload.isHere ? full : gettingFull };
              },
            });
          m.state(at)
            /** The viewer closed, or a video opened: nothing is tracked. */
            .on(closed, {
              to: [nothingOpen],
              handler: (_e, options) => {
                options.context.set({ id: undefined, retries: 0 });
                return { state: nothingOpen };
              },
            });
        }
        for (const at of [full, gettingFull, showingSmallCopy, requestFailed]) {
          m.state(at)
            /** The full photo is on screen. One for an earlier photo is ignored. */
            .on(drawn, {
              to: [full],
              handler: (e, options) => {
                if (e.payload.id !== options.context.get().id) return {};
                return { state: full };
              },
            });
        }
        for (const at of [gettingFull, showingSmallCopy]) {
          m.state(at)
            /** The full copy did not come: the label says why. One for an earlier photo is ignored. */
            .on(requestLost, {
              to: [requestFailed],
              handler: (e, options) => {
                if (e.payload.id !== options.context.get().id) return {};
                return { state: requestFailed };
              },
            });
        }
        m.state(gettingFull)
          /** Half a second passed and the full photo is not here: the label shows. One for an earlier photo is ignored. */
          .on(waited, {
            to: [showingSmallCopy],
            handler: (e, options) => {
              if (e.payload.id !== options.context.get().id) return {};
              return { state: showingSmallCopy };
            },
          });
        m.state(requestFailed)
          /** A phone with the full photo connected: it is asked for again. */
          .on(holderConnected, {
            to: [gettingFull],
            handler: (_e, options) => {
              const c = options.context.get();
              options.context.set({ ...c, retries: c.retries + 1 });
              return { state: gettingFull };
            },
          });
      },
    });
  },
});

export const fullPhotoEvents = {
  photoOpened,
  drawn,
  requestLost,
  waited,
  holderConnected,
  closed,
};

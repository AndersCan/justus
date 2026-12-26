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
const failed = event("FAILED")<{ id: string }>();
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
      inputs: [photoOpened, drawn, failed, waited, holderConnected, closed],
      internal: [],
      outputs: [],
      states: allStates,
      initial: nothingOpen,
      context: startingContext,
      setup: (m) => {
        for (const at of allStates) {
          m.state(at).on(photoOpened, {
            to: [full, gettingFull],
            handler: (e, options) => {
              options.context.set({ id: e.payload.id, retries: 0 });
              return { state: e.payload.isHere ? full : gettingFull };
            },
          });
          m.state(at).on(closed, {
            to: [nothingOpen],
            handler: (_e, options) => {
              options.context.set({ id: undefined, retries: 0 });
              return { state: nothingOpen };
            },
          });
        }
        for (const at of [full, gettingFull, showingSmallCopy, requestFailed]) {
          m.state(at).on(drawn, {
            to: [full],
            handler: (e, options) => {
              if (e.payload.id !== options.context.get().id) return {};
              return { state: full };
            },
          });
        }
        for (const at of [gettingFull, showingSmallCopy]) {
          m.state(at).on(failed, {
            to: [requestFailed],
            handler: (e, options) => {
              if (e.payload.id !== options.context.get().id) return {};
              return { state: requestFailed };
            },
          });
        }
        m.state(gettingFull).on(waited, {
          to: [showingSmallCopy],
          handler: (e, options) => {
            if (e.payload.id !== options.context.get().id) return {};
            return { state: showingSmallCopy };
          },
        });
        m.state(requestFailed).on(holderConnected, {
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
  failed,
  waited,
  holderConnected,
  closed,
};

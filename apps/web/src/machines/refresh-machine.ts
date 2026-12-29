import { Actor, type Clock, event, machine, state } from "@mantaq/core";
import { askBackend, type Reply } from "./actor-utils";
import { foldersActor } from "./folders-machine";
import { galleryActor } from "./gallery-machine";
import { refreshEverything } from "./refresh-everything";
import { requestsActor } from "./requests-machine";
import { syncActor } from "./sync-machine";

/**
 * A refresh the person asked for, by pulling the page down or with the Refresh button. Everything
 * also refreshes by itself on a push; this is for someone who wants to be sure.
 */

/** Nothing the person asked for is running. */
const resting = state("resting")();
/** The photos, albums, requests and sync status are being read again; the person sees a spinner. */
const refreshing = state("refreshing")();

/** The person pulled the page down far enough, or pressed Refresh. */
export const refreshAsked = event("REFRESH_ASKED")();
/** Everything was read again. */
const everythingLoaded = event("EVERYTHING_LOADED")();
/** Something could not be read again. */
const refreshFailed = event("REFRESH_FAILED")();
/** The refresh is over; the page says whether it worked. */
export const refreshEnded = event("REFRESH_ENDED")<{ failed: boolean }>();

/** A refresh answered at once still shows its spinner this long, so the person sees that it ran. */
export const SHORTEST_REFRESH_MS = 600;

/**
 * The longest a refresh waits for its lists. A list that has not answered by then will not: a request
 * to the app gives up after 5 s by itself. Then the spinner goes and the person is told.
 */
export const LONGEST_REFRESH_MS = 10_000;

interface RefreshOptions {
  clock: Clock;
  refreshAll?: (signal: AbortSignal) => Promise<Reply<unknown>>;
}

/** Reads every list again; `signal` is aborted when the refresh is over, so late answers are dropped. */
function refreshTheApp(signal: AbortSignal) {
  return refreshEverything(
    {
      gallery: galleryActor,
      sync: syncActor,
      folders: foldersActor,
      requests: requestsActor,
    },
    signal,
  );
}

/** Reading goes through `refreshAll` and the wait through `clock`, so tests and the flow inspector can drive both. */
export const refreshMachine = machine("listRefresh", {
  create: (options: RefreshOptions) => {
    const { clock, refreshAll = refreshTheApp } = options;
    return Actor({
      inputs: [refreshAsked],
      internal: [everythingLoaded, refreshFailed],
      outputs: [refreshEnded],
      states: [resting, refreshing],
      initial: resting,
      clock,
      setup: (m) => {
        m.state(resting)
          /** Everything is read again. */
          .on(refreshAsked, { to: [refreshing], handler: () => ({ state: refreshing }) });
        m.state(refreshing)
          /** Everything is asked for at once; the refresh ends when all of it is in and the spinner was seen. */
          .effect({
            name: "refreshing",
            sends: [everythingLoaded, refreshFailed],
            fn: ({ signal, emit }) => {
              clock.setTimeout(LONGEST_REFRESH_MS, {
                cb: () => emit(refreshFailed.create()),
                signal,
              });
              const seen = new Promise<void>((resolve) => {
                clock.setTimeout(SHORTEST_REFRESH_MS, { cb: resolve, signal });
              });
              return askBackend(
                { signal, emit },
                {
                  async ask() {
                    const [outcome] = await Promise.all([refreshAll(signal), seen]);
                    return outcome;
                  },
                  done: () => everythingLoaded.create(),
                  failed: () => refreshFailed.create(),
                },
              );
            },
          })
          /** All of it is in: the spinner goes. */
          .on(everythingLoaded, {
            to: [resting],
            handler: () => ({ state: resting, emit: [refreshEnded.create({ failed: false })] }),
          })
          /** Some of it did not come: the spinner goes and the person is told. */
          .on(refreshFailed, {
            to: [resting],
            handler: () => ({ state: resting, emit: [refreshEnded.create({ failed: true })] }),
          });
      },
    });
  },
});

export type RefreshActor = ReturnType<typeof refreshMachine.create>;

export const refreshActor = refreshMachine.create();

export const refresh = {
  isRunning: () => refreshActor.snapshot().path[0] === "refreshing",
  ask: () => refreshActor.send(refreshAsked.create()),
};

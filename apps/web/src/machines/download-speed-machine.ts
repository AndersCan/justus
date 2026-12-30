import { Actor, type Clock, event, machine, type Snapshot, state } from "@mantaq/core";
import { withTimeout } from "@mantaq/sugar";
import type { DownloadSpeed } from "@justus/core";

/**
 * The download speed line: how fast one album's photos arrive on this phone, pushed by the
 * backend while bytes come in and once more when they stop. Same pattern as the sync machine,
 * with the timers of kid mode: a wait runs on the clock, and a new push restarts it.
 */

/** Holds the latest speed the backend sent for the album sync shows. */
export interface DownloadSpeedContext {
  /** The latest speed, or none when nothing is arriving. */
  speed?: DownloadSpeed;
}

export interface DownloadSpeedOptions {
  /** Real time by default; a virtual clock in tests. */
  clock?: Clock;
}

/** The wait after the last speed while photos arrive. The backend pushes at least once a second, so a longer silence means it stopped. */
export const ARRIVING_EXPIRY_MS = 5_000;
/** The wait once photos have arrived: long enough that a person who looked away still sees that all came. */
export const ARRIVED_EXPIRY_MS = 10 * 60_000;

/** Nothing is arriving: no line shows. */
const nothingArriving = state("nothingArriving")();
/** The line shows the live speed while photos arrive, and the speed over the whole run once it is over. */
const showingSpeed = state("showingSpeed")();

/** The backend pushed a speed for the album sync shows. */
export const speedSeen = event("SPEED_SEEN")<{ speed: DownloadSpeed }>();
/** The wait ran out: the backend stopped, or the person had time to read the result. */
const speedTooOld = event("SPEED_TOO_OLD")();

/**
 * The download speed machine. Each new speed replaces the last and restarts the wait, which is
 * short while photos arrive and long once `isDone`; when it runs out the speed is cleared.
 */
export const downloadSpeedMachine = machine("downloadSpeed", {
  create: (options: DownloadSpeedOptions = {}) => {
    const { clock } = options;
    return Actor({
      inputs: [speedSeen],
      internal: [speedTooOld],
      states: [nothingArriving, showingSpeed],
      initial: nothingArriving,
      clock,
      context: {} as DownloadSpeedContext,
      setup: (m) => {
        for (const from of [nothingArriving, showingSpeed]) {
          m.state(from)
            /** A speed arrives: the line shows it, and the wait starts again. */
            .on(speedSeen, {
              to: [showingSpeed],
              handler: (e, { context }) => {
                // In the context, so a new speed redraws the line while the state stays the same.
                context.set({ speed: e.payload.speed });
                return { state: showingSpeed };
              },
            });
        }

        m.state(showingSpeed)
          /** Waits for the next speed: 5 seconds while photos arrive, 10 minutes once they have arrived. */
          .effect({
            name: "speedExpiry",
            sends: [speedTooOld],
            fn: (input) => {
              const isDone = input.context.get().speed?.isDone === true;
              withTimeout(isDone ? ARRIVED_EXPIRY_MS : ARRIVING_EXPIRY_MS, {
                input,
                event: () => speedTooOld.create(),
              });
            },
          })
          /** The backend stopped, or the person had time to read the result: the line goes away. */
          .on(speedTooOld, {
            to: [nothingArriving],
            handler: (_e, { context }) => {
              context.set({});
              return { state: nothingArriving };
            },
          });
      },
    });
  },
});

export type DownloadSpeedActor = ReturnType<typeof downloadSpeedMachine.create>;

/** The one download speed actor the app reads and the push handler feeds. */
export const downloadSpeedActor = downloadSpeedMachine.create({});

/** The speed to show: none while nothing is arriving. */
export function shownSpeed(snapshot: Snapshot<DownloadSpeedContext>): DownloadSpeed | undefined {
  return snapshot.context.speed;
}

export const downloadSpeed = {
  /** A speed was pushed for the album sync shows. */
  seen: (speed: DownloadSpeed) => downloadSpeedActor.send(speedSeen.create({ speed })),
};

import { Actor, type Clock, event, machine, type Snapshot, state } from "@mantaq/core";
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
/** Photos are arriving: the line shows the live speed. */
const photosArriving = state("photosArriving")();
/** The run is over: the line shows the speed over the whole run. */
const photosArrived = state("photosArrived")();

/** The backend pushed a speed for the album sync shows. */
export const speedSeen = event("SPEED_SEEN")<{ speed: DownloadSpeed }>();
/** The wait ran out: the backend stopped, or the person had time to read the result. */
const speedTooOld = event("SPEED_TOO_OLD")();

/**
 * The download speed machine. A speed with `isDone` false starts or keeps the arriving wait;
 * a speed with `isDone` true starts the arrived wait. Each new speed replaces the last and
 * restarts the wait; when a wait runs out with no new speed the speed is cleared.
 */
export const downloadSpeedMachine = machine("downloadSpeed", {
  create: (options: DownloadSpeedOptions = {}) => {
    const { clock } = options;
    return Actor({
      inputs: [speedSeen],
      internal: [speedTooOld],
      states: [nothingArriving, photosArriving, photosArrived],
      initial: nothingArriving,
      clock,
      context: {} as DownloadSpeedContext,
      setup: (m) => {
        m.state(nothingArriving)
          /** The first speed of a run: photos are arriving, or the run is already done. */
          .on(speedSeen, {
            to: [photosArriving, photosArrived],
            handler: (e, { context }) => {
              context.set({ speed: e.payload.speed });
              return {
                state: e.payload.speed.isDone ? photosArrived : photosArriving,
              };
            },
          });

        m.state(photosArriving)
          /** Waits for the next speed; silence this long means the backend stopped. */
          .effect({
            name: "arrivingExpiry",
            sends: [speedTooOld],
            fn: ({ signal, emit }) => {
              clock?.setTimeout(ARRIVING_EXPIRY_MS, {
                cb: () => emit(speedTooOld.create()),
                signal,
              });
            },
          })
          /** A new speed replaces the last and restarts the wait. */
          .on(speedSeen, {
            to: [photosArriving, photosArrived],
            handler: (e, { context }) => {
              context.set({ speed: e.payload.speed });
              return {
                state: e.payload.speed.isDone ? photosArrived : photosArriving,
              };
            },
          })
          /** The backend stopped: the line goes away. */
          .on(speedTooOld, {
            to: [nothingArriving],
            handler: (_e, { context }) => {
              context.set({});
              return { state: nothingArriving };
            },
          });

        m.state(photosArrived)
          /** Waits so the person can read the finished speed. */
          .effect({
            name: "arrivedExpiry",
            sends: [speedTooOld],
            fn: ({ signal, emit }) => {
              clock?.setTimeout(ARRIVED_EXPIRY_MS, {
                cb: () => emit(speedTooOld.create()),
                signal,
              });
            },
          })
          /** Another run starts: a speed still arriving replaces the finished one. */
          .on(speedSeen, {
            to: [photosArriving, photosArrived],
            handler: (e, { context }) => {
              context.set({ speed: e.payload.speed });
              return {
                state: e.payload.speed.isDone ? photosArrived : photosArriving,
              };
            },
          })
          /** The person had time to read it: the line goes away. */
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
  if (snapshot.path[0] === "nothingArriving") return undefined;
  return snapshot.context.speed;
}

export const downloadSpeed = {
  /** A speed was pushed for the album sync shows. */
  seen: (speed: DownloadSpeed) => downloadSpeedActor.send(speedSeen.create({ speed })),
};

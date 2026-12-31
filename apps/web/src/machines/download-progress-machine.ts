import { Actor, type Clock, event, machine, type Snapshot, state } from "@mantaq/core";
import { withTimeout } from "@mantaq/sugar";
import type { DownloadProgress } from "@justus/core";

/**
 * How far the photo or video is that comes now, of the album on screen. The backend pushes it while bytes come and
 * says nothing when they stop, so a silence ends it. Same pattern as the download speed.
 */
export interface DownloadProgressContext {
  /** The latest push, or none when nothing comes. */
  progress?: DownloadProgress;
}

export interface DownloadProgressOptions {
  /** Real time by default; a virtual clock in tests. */
  clock?: Clock;
}

/** The backend pushes about once a second while bytes come. */
export const PROGRESS_EXPIRY_MS = 5_000;

/** Nothing comes that this phone knows of: no bar and no ring. */
const nothingComing = state("nothingComing")();
/** A photo or video comes: the card shows its bar, its tile a ring. */
const fileComing = state("fileComing")();

/** The backend said how far the file is that comes now. */
export const progressSeen = event("PROGRESS_SEEN")<{ progress: DownloadProgress }>();
/** The backend said nothing for a while: the bytes stopped. */
const progressTooOld = event("PROGRESS_TOO_OLD")();

export const downloadProgressMachine = machine("downloadProgress", {
  create: (options: DownloadProgressOptions = {}) => {
    const { clock } = options;
    return Actor({
      inputs: [progressSeen],
      internal: [progressTooOld],
      states: [nothingComing, fileComing],
      initial: nothingComing,
      clock,
      context: {} as DownloadProgressContext,
      setup: (m) => {
        for (const from of [nothingComing, fileComing]) {
          m.state(from)
            /** More of a file came: it shows, and the wait starts again. */
            .on(progressSeen, {
              to: [fileComing],
              handler: (e, { context }) => {
                context.set({ progress: e.payload.progress });
                return { state: fileComing };
              },
            });
        }

        m.state(fileComing)
          /** Waits for the next push, 5 seconds. */
          .effect({
            name: "progressExpiry",
            sends: [progressTooOld],
            fn: (input) => {
              withTimeout(PROGRESS_EXPIRY_MS, { input, event: () => progressTooOld.create() });
            },
          })
          /** The bytes stopped: the bar and the ring go. */
          .on(progressTooOld, {
            to: [nothingComing],
            handler: (_e, { context }) => {
              context.set({});
              return { state: nothingComing };
            },
          });
      },
    });
  },
});

/** The one download progress actor the app reads and the push handler feeds. */
export const downloadProgressActor = downloadProgressMachine.create({});

/** What comes now; none while nothing does. */
export function shownProgress(
  snapshot: Snapshot<DownloadProgressContext>,
): DownloadProgress | undefined {
  return snapshot.context.progress;
}

export const downloadProgress = {
  /** A push for the album on screen. */
  seen: (progress: DownloadProgress) =>
    downloadProgressActor.send(progressSeen.create({ progress })),
};

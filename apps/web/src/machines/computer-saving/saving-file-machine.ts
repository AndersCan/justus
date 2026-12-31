import type { DownloadProgress, DownloadSpeed } from "@justus/core";
import { Actor, type Clock, event, machine, state } from "@mantaq/core";
import { withTimeout } from "@mantaq/sugar";

/**
 * On somebody's computer: the photo or video it saves now, and how fast. Several albums can come at once. The backend
 * says so while bytes come, and nothing when they stop, so a silence ends it.
 */

interface Heard {
  /** When the backend said so, by the clock of the machine. */
  at: number;
}

export interface SavingFileContext {
  /** The file that shows. It stays while its album goes on, so that it does not jump between two albums. */
  file?: DownloadProgress & Heard;
  /** The last speed of each album that is on its way, by the album's id. */
  speeds: Readonly<Record<string, Heard & { bytesPerSecond: number }>>;
}

export interface SavingFileOptions {
  clock: Clock;
}

/** The backend speaks about once a second while bytes come. */
export const SILENCE_MS = 5_000;

const nothing: SavingFileContext = { speeds: {} };

/** Nothing comes. */
const nothingComing = state("nothingComing")();
/** Something comes: the page shows the file and the speed. */
const fileComing = state("fileComing")();

/** The backend said how far a file is. */
export const fileSeen = event("FILE_SEEN")<{ progress: DownloadProgress }>();
/** The backend said how fast an album comes, or that it ended. */
export const albumSpeedSeen = event("ALBUM_SPEED_SEEN")<{ speed: DownloadSpeed }>();
/** The backend said nothing for a while. */
const wentQuiet = event("WENT_QUIET")();

interface NowOptions {
  now: number;
}

interface WithFileOptions extends NowOptions {
  progress: DownloadProgress;
}

/** The file that was heard of shows, unless one of another album does that is still on its way. */
export function withFile(context: SavingFileContext, options: WithFileOptions): SavingFileContext {
  const { progress, now } = options;
  const shown = { ...progress, at: now };
  const { file } = context;
  if (file === undefined || file.folderId === progress.folderId) return { ...context, file: shown };
  if (now - file.at < SILENCE_MS) return context;
  return { ...context, file: shown };
}

interface WithSpeedOptions extends NowOptions {
  speed: DownloadSpeed;
}

/** With the newest speed of that album. Once it is done, its speed goes, and its file too. */
export function withSpeed(
  context: SavingFileContext,
  options: WithSpeedOptions,
): SavingFileContext {
  const { speed, now } = options;
  const speeds = withSpeedFresh(context.speeds, { now });
  if (speed.isDone) {
    delete speeds[speed.folderId];
    const { file } = context;
    const isOwnFile = file?.folderId === speed.folderId;
    return { speeds, file: isOwnFile ? undefined : file };
  }
  return {
    ...context,
    speeds: { ...speeds, [speed.folderId]: { bytesPerSecond: speed.bytesPerSecond, at: now } },
  };
}

interface WithSpeedFreshOptions {
  now: number;
}

function withSpeedFresh(
  speeds: SavingFileContext["speeds"],
  options: WithSpeedFreshOptions,
): Record<string, Heard & { bytesPerSecond: number }> {
  const fresh: Record<string, Heard & { bytesPerSecond: number }> = {};
  for (const [folderId, heard] of Object.entries(speeds)) {
    if (options.now - heard.at < SILENCE_MS) fresh[folderId] = heard;
  }
  return fresh;
}

/** What comes in a second over all albums in `speeds`, added up; undefined without any. */
export function savingSpeed(context: SavingFileContext): number | undefined {
  const heards = Object.values(context.speeds);
  if (heards.length === 0) return undefined;
  let total = 0;
  for (const heard of heards) total += heard.bytesPerSecond;
  return total;
}

export const savingFileMachine = machine("savingFile", {
  create: (options: SavingFileOptions) => {
    const { clock } = options;
    return Actor({
      inputs: [fileSeen, albumSpeedSeen],
      internal: [wentQuiet],
      states: [nothingComing, fileComing],
      initial: nothingComing,
      clock,
      context: nothing,
      setup: (m) => {
        for (const from of [nothingComing, fileComing]) {
          m.state(from)
            /** More of a file came, and the wait starts again. */
            .on(fileSeen, {
              to: [fileComing],
              handler: (e, { context }) => {
                context.set(withFile(context.get(), { ...e.payload, now: clock.now() }));
                return { state: fileComing };
              },
            })
            /** The speed of an album, or its end. */
            .on(albumSpeedSeen, {
              to: [fileComing],
              handler: (e, { context }) => {
                context.set(withSpeed(context.get(), { ...e.payload, now: clock.now() }));
                return { state: fileComing };
              },
            });
        }

        m.state(fileComing)
          /** Waits for the next word of the backend. */
          .effect({
            name: "silence",
            sends: [wentQuiet],
            fn: (input) => {
              withTimeout(SILENCE_MS, { input, event: () => wentQuiet.create() });
            },
          })
          /** The bytes stopped: the file and the speed go. */
          .on(wentQuiet, {
            to: [nothingComing],
            handler: (_e, { context }) => {
              context.set(nothing);
              return { state: nothingComing };
            },
          });
      },
    });
  },
});

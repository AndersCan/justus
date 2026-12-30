import type { ClearProgress, ClearRequest, ClearResult, StorageReport } from "@justus/core";
import { Actor, event, machine, state } from "@mantaq/core";

/** What Justus keeps on this phone, and the way to get space back: clear originals. */

export interface StoragePort {
  read(): Promise<StorageReport>;
  clear(request: ClearRequest): Promise<ClearResult>;
}

const examplePort: StoragePort = {
  read: () => Promise.resolve({ totalBytes: 0, freeBytes: 1, albums: [] }),
  clear: () => Promise.resolve({ cleared: 1, freedBytes: 1, kept: [] }),
};

/** How the last thing the person asked for ended. */
export type StorageEnding = { kind: "cleared"; result: ClearResult } | { kind: "notCleared" };

export interface StorageContext {
  /** Kept while it is read again, so the page does not go blank. */
  report?: StorageReport | undefined;
  progress?: ClearProgress | undefined;
  ending?: StorageEnding | undefined;
}

interface StorageOptions {
  port?: StoragePort;
}

/** The Storage page has not been opened. */
const storageUnread = state("storageUnread")();
/** The phone counts what it keeps. */
const readingStorage = state("readingStorage")();
/** The page shows what the phone keeps. */
const showingStorage = state("showingStorage")();
/** The phone could not count what it keeps. */
const couldNotReadStorage = state("couldNotReadStorage")();
/** Originals of one album are taken off this phone, as the person asked. */
const clearingSpace = state("clearingSpace")<ClearRequest>();
/** Photos were already being cleared when the page was read, for example after a reload. */
const followingClear = state("followingClear")();

/** The person opens the Storage page, or taps Retry. */
export const pageOpened = event("PAGE_OPENED")();
/** The person confirms Clear space for an album. */
export const clearAsked = event("CLEAR_ASKED")<ClearRequest>();
/** The phone says how far the clearing is. */
export const progressed = event("PROGRESSED")<ClearProgress>();
/** The phone counted what it keeps. */
const storageRead = event("STORAGE_READ")<{ report: StorageReport }>();
/** The count did not come. */
const readFailed = event("READ_FAILED")();
/** The clearing ended, well or not. */
const ended = event("ENDED")<{ ending: StorageEnding }>();

/** How long the bar stands still before the phone is asked whether it still clears. Asking counts every file, so not more often. */
const STILL_MS = 10_000;

function isUnderWay(progress: ClearProgress | undefined): boolean {
  return progress !== undefined && progress.done < progress.total;
}

export const storageMachine = machine("storage", {
  create: (options: StorageOptions) => {
    const { port = examplePort } = options;
    const startingContext: StorageContext = {};
    return Actor({
      inputs: [pageOpened, clearAsked, progressed],
      internal: [storageRead, readFailed, ended],
      outputs: [],
      states: [
        storageUnread,
        readingStorage,
        showingStorage,
        couldNotReadStorage,
        clearingSpace,
        followingClear,
      ],
      initial: storageUnread,
      context: startingContext,
      setup: (m) => {
        for (const at of [storageUnread, showingStorage, couldNotReadStorage, followingClear]) {
          m.state(at)
            /** The phone counts again; what an earlier clearing did is no longer said. */
            .on(pageOpened, {
              to: [readingStorage],
              handler: (_e, { context }) => {
                context.set({ report: context.get().report });
                return { state: readingStorage };
              },
            });
        }
        m.state(readingStorage)
          /** Asks the phone. */
          .effect({
            name: "readingStorage",
            sends: [storageRead, readFailed],
            fn: ({ signal, emit }) =>
              port.read().then(
                (report) => {
                  if (!signal.aborted) emit(storageRead.create({ report }));
                },
                () => {
                  if (!signal.aborted) emit(readFailed.create());
                },
              ),
          })
          /** The page shows it. A clearing still under way is followed to its end. */
          .on(storageRead, {
            to: [showingStorage, followingClear],
            handler: (e, { context }) => {
              const { report } = e.payload;
              if (isUnderWay(report.clearing)) {
                context.set({ report, progress: report.clearing });
                return { state: followingClear };
              }
              context.set({ report, ending: context.get().ending });
              return { state: showingStorage };
            },
          })
          /** The page says so, with Retry. */
          .on(readFailed, {
            to: [couldNotReadStorage],
            handler: () => ({ state: couldNotReadStorage }),
          });

        m.state(showingStorage)
          /** The phone asks the others and clears what they have. */
          .on(clearAsked, {
            to: [clearingSpace],
            handler: (e, { context }) => {
              context.set({ report: context.get().report });
              return { state: clearingSpace.create(e.payload) };
            },
          });

        m.state(clearingSpace)
          /** Answers when every photo is cleared or kept. */
          .effect({
            name: "clearingSpace",
            sends: [ended],
            fn: async ({ signal, emit, state: current }) => {
              const ending = await port.clear(current.payload).then(
                (result): StorageEnding => ({ kind: "cleared", result }),
                (): StorageEnding => ({ kind: "notCleared" }),
              );
              if (!signal.aborted) emit(ended.create({ ending }));
            },
          });
        m.state(clearingSpace)
          /** The page says how it ended, and the phone counts again. */
          .on(ended, {
            to: [readingStorage],
            handler: (e, { context }) => {
              context.set({ report: context.get().report, ending: e.payload.ending });
              return { state: readingStorage };
            },
          });
        m.state(clearingSpace)
          /** The bar moves. */
          .on(progressed, {
            handler: (e, { context }) => {
              context.set({ ...context.get(), progress: e.payload });
              return {};
            },
          });
        m.state(followingClear)
          /** A clearing that stopped midway, because Justus started again, never tells its end. */
          .effect({
            name: "askingWhetherItClears",
            sends: [storageRead],
            fn: ({ signal, emit, context }) => {
              let seen = context.get().progress;
              let isAsking = false;
              const timer = setInterval(async () => {
                const { progress } = context.get();
                const hasMoved = progress !== seen;
                seen = progress;
                if (hasMoved || isAsking) return;
                isAsking = true;
                const report = await port.read().catch(() => undefined);
                isAsking = false;
                if (report && !signal.aborted) emit(storageRead.create({ report }));
              }, STILL_MS);
              signal.addEventListener("abort", () => clearInterval(timer));
            },
          })
          /** It still clears, or the page shows what the phone keeps now. */
          .on(storageRead, {
            to: [showingStorage],
            handler: (e, { context }) => {
              const { report } = e.payload;
              if (isUnderWay(report.clearing)) return {};
              context.set({ report });
              return { state: showingStorage };
            },
          })
          /** The bar moves; at the end the phone counts again. */
          .on(progressed, {
            to: [readingStorage],
            handler: (e, { context }) => {
              const { report } = context.get();
              if (!isUnderWay(e.payload)) {
                context.set({ report });
                return { state: readingStorage };
              }
              context.set({ report, progress: e.payload });
              return {};
            },
          });
      },
    });
  },
});

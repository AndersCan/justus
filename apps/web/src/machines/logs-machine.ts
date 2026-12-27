import { Actor, event, state, type Snapshot, machine } from "@mantaq/core";
import type { LogEntry, LogLevel } from "@justus/core";
import { LOG_LEVELS } from "@justus/core";

/** The live log tail: what was fetched and which filters are on. */

export type LogsContext = {
  entries: LogEntry[];
  level: LogLevel | "all";
  sources: string[];
  paused: boolean;
  /** Lines without plain words are shown too. */
  technical: boolean;
  error: string | undefined;
  loading: boolean;
  /** A file with the logs is being made or handed over. */
  downloading: boolean;
  updatedAt: number | undefined;
};

/** A fetch started. */
const loadingStarted = event("LOGS_FETCH_STARTED")();
/** A fetch returned these entries. */
const loaded = event("LOGS_FETCHED")<{ entries: LogEntry[]; at: number }>();
/** A fetch failed. */
const loadFailed = event("LOAD_FAILED")<{ message: string }>();
/** The minimum severity was changed. */
const levelChosen = event("LEVEL_CHOSEN")<{ level: LogLevel | "all" }>();
/** A source was switched on or off. */
const sourceToggled = event("SOURCE_TOGGLED")<{ source: string }>();
/** Live updates were paused or resumed. */
const paused = event("PAUSED")<{ paused: boolean }>();
/** The lines without plain words were shown or hidden. */
const technicalToggled = event("TECHNICAL_TOGGLED")();
/** The log buffer was cleared. */
const cleared = event("CLEARED")<{ at: number }>();

/** A download began. */
const downloadStarted = event("DOWNLOAD_STARTED")();
/** The download is done, or failed. */
const downloadEnded = event("DOWNLOAD_ENDED")();

/** The tail is shown and can be filtered at any time. */
const holdingLogs = state("holdingLogs")();

export const logsMachine = machine("logs", {
  create: () => {
    return Actor({
      inputs: [
        loadingStarted,
        loaded,
        loadFailed,
        levelChosen,
        sourceToggled,
        paused,
        technicalToggled,
        cleared,
        downloadStarted,
        downloadEnded,
      ],
      internal: [],
      outputs: [],
      states: [holdingLogs],
      initial: holdingLogs,
      context: {
        entries: [],
        level: "all",
        sources: [],
        paused: false,
        technical: false,
        error: undefined,
        loading: false,
        downloading: false,
        updatedAt: undefined,
      } as LogsContext,
      setup: (m) => {
        m.any()
          /** A fetch is in flight. */
          .on(loadingStarted, {
            handler: (_e, opts) => {
              opts.context.set({ ...opts.context.get(), loading: true });
              return {};
            },
          })
          /** Fresh entries replace the old ones (lines already held keep their objects) and any error is cleared. */
          .on(loaded, {
            handler: (e, opts) => {
              const c = opts.context.get();
              opts.context.set({
                ...c,
                loading: false,
                error: undefined,
                entries: keepSeenEntries(c.entries, e.payload.entries),
                updatedAt: e.payload.at,
              });
              return {};
            },
          })
          /** The fetch failed: the old entries stay and the error is shown. */
          .on(loadFailed, {
            handler: (e, opts) => {
              opts.context.set({ ...opts.context.get(), loading: false, error: e.payload.message });
              return {};
            },
          })
          /** The severity filter changes. */
          .on(levelChosen, {
            handler: (e, opts) => {
              opts.context.set({ ...opts.context.get(), level: e.payload.level });
              return {};
            },
          })
          /** A source filter is added or removed. */
          .on(sourceToggled, {
            handler: (e, opts) => {
              const c = opts.context.get();
              const { source } = e.payload;
              const next = c.sources.includes(source)
                ? c.sources.filter((s) => s !== source)
                : [...c.sources, source];
              opts.context.set({ ...c, sources: next });
              return {};
            },
          })
          /** Polling pauses or resumes. */
          .on(paused, {
            handler: (e, opts) => {
              opts.context.set({ ...opts.context.get(), paused: e.payload.paused });
              return {};
            },
          })
          /** The technical lines come into view, or leave it. */
          .on(technicalToggled, {
            handler: (_e, opts) => {
              const c = opts.context.get();
              opts.context.set({ ...c, technical: !c.technical });
              return {};
            },
          })
          /** The buffer was cleared on the device. */
          .on(cleared, {
            handler: (e, opts) => {
              opts.context.set({ ...opts.context.get(), entries: [], updatedAt: e.payload.at });
              return {};
            },
          })
          /** Until it ends, a second download cannot start. */
          .on(downloadStarted, {
            handler: (_e, opts) => {
              opts.context.set({ ...opts.context.get(), downloading: true });
              return {};
            },
          })
          /** Another download may start. */
          .on(downloadEnded, {
            handler: (_e, opts) => {
              opts.context.set({ ...opts.context.get(), downloading: false });
              return {};
            },
          });
      },
    });
  },
});

export type LogsActor = ReturnType<typeof logsMachine.create>;

export const logsEvents = {
  loadingStarted,
  loaded,
  loadFailed,
  levelChosen,
  sourceToggled,
  paused,
  technicalToggled,
  cleared,
  downloadStarted,
  downloadEnded,
};

/** Origin sources present in the entries (backend / web / …). */
export function collectSources(entries: LogEntry[]): string[] {
  const set = new Set<string>();
  for (const e of entries) set.add(e.source);
  return [...set].sort();
}

/** Filter by minimum severity + selected sources. Empty source set = all sources. */
export function filterLogEntries(
  entries: LogEntry[],
  level: LogLevel | "all",
  sources: ReadonlySet<string>,
): LogEntry[] {
  const min = level === "all" ? -1 : LOG_LEVELS.indexOf(level);
  return entries.filter((e) => {
    if (min >= 0 && LOG_LEVELS.indexOf(e.level) < min) return false;
    if (sources.size > 0 && !sources.has(e.source)) return false;
    return true;
  });
}

/** The entries that pass the current filters. */
export function visibleEntries(s: Snapshot<LogsContext>): LogEntry[] {
  return filterLogEntries(s.context.entries, s.context.level, new Set(s.context.sources));
}

/** The sources to offer as filters. */
export function availableSources(s: Snapshot<LogsContext>): string[] {
  return collectSources(s.context.entries);
}

/** One log line's identity: its sequence number and time, both set once by the backend. */
export function logKey(e: LogEntry): string {
  return `${e.seq}:${e.ts}`;
}

/** The fetched lines, reusing the objects already held for lines seen before;
 * the held array itself when nothing changed. */
export function keepSeenEntries(held: readonly LogEntry[], fetched: LogEntry[]): LogEntry[] {
  const byKey = new Map(held.map((e) => [logKey(e), e]));
  const kept = fetched.map((e) => byKey.get(logKey(e)) ?? e);
  const same = kept.length === held.length && kept.every((e, i) => e === held[i]);
  return same ? (held as LogEntry[]) : kept;
}

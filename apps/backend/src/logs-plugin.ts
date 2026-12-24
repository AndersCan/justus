import { CoreError, definePlugin } from "@ekrooh/bare/core";
import { type LogEntry, LOGS_VIEW_MAX_ENTRIES, logSpecs } from "@justus/core";
import type { LogCollector } from "./log-collector";
import { isAppEnded } from "./uncaught-log";

/** The collector surface the plugin needs (kept narrow so tests can stub it). */
export type LogCollectorLike = Pick<LogCollector, "view" | "save" | "clear">;

/** Byte budget for the `logs.view` result; the framed response header caps at 65535. */
export const LOGS_VIEW_MAX_BYTES = 48 * 1024;

export interface FitLogEntriesOptions {
  maxBytes: number;
}

const ELLIPSIS = "\u2026";

function entryBytes(entry: LogEntry): number {
  return Buffer.byteLength(JSON.stringify(entry), "utf8") + 1;
}

/**
 * Returns `entry` unchanged when its JSON fits in `limit` bytes; otherwise the
 * longest message prefix (whole code points) plus an ellipsis that does.
 */
function clampEntry(entry: LogEntry, limit: number): LogEntry {
  if (entryBytes(entry) <= limit) return entry;
  const chars = Array.from(entry.message);
  const withPrefix = (count: number): LogEntry => ({
    ...entry,
    message: `${chars.slice(0, count).join("")}${ELLIPSIS}`,
  });
  let lo = 0;
  let hi = chars.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (entryBytes(withPrefix(mid)) <= limit) lo = mid;
    else hi = mid - 1;
  }
  return withPrefix(lo);
}

/**
 * Keeps the newest entries whose JSON fits in `options.maxBytes`, preserving order.
 * An entry larger than a quarter of the budget has its message cut with an ellipsis,
 * so one oversized line cannot empty the result. The last error that ended the app always stays.
 */
export function fitLogEntries(entries: LogEntry[], options: FitLogEntriesOptions): LogEntry[] {
  const { maxBytes } = options;
  const perEntry = Math.floor(maxBytes / 4);
  const clamped = entries.map((entry) => clampEntry(entry, perEntry));
  const appEnded = clamped.filter(isAppEnded).at(-1);
  let bytes = appEnded ? entryBytes(appEnded) : 0;
  let start = clamped.length;
  while (start > 0) {
    const entry = clamped[start - 1];
    const size = entry === appEnded ? 0 : entryBytes(entry);
    if (bytes + size > maxBytes) break;
    bytes += size;
    start -= 1;
  }
  const newest = clamped.slice(start);
  return !appEnded || newest.includes(appEnded) ? newest : [appEnded, ...newest];
}

function errResult(error: unknown): [CoreError, null] {
  const message = error instanceof Error ? error.message : String(error);
  return [new CoreError("PLUGIN_ERROR", message), null];
}

/** The `justus.logs` plugin — the framed-socket surface the web Logs page polls. */
export function createLogsPlugin(deps: { collector: LogCollectorLike }) {
  return definePlugin("justus.logs", logSpecs, {
    capabilities: ["logs"],
    invoke: {
      view: (args) => {
        try {
          const tail = typeof args.tail === "number" ? args.tail : LOGS_VIEW_MAX_ENTRIES;
          const entries = deps.collector.view({
            tail: Math.min(tail, LOGS_VIEW_MAX_ENTRIES),
            ...(typeof args.level === "string" ? { level: args.level as never } : {}),
            ...(Array.isArray(args.sources) ? { sources: args.sources } : {}),
          });
          return [null, { entries: fitLogEntries(entries, { maxBytes: LOGS_VIEW_MAX_BYTES }) }];
        } catch (e) {
          return errResult(e);
        }
      },
      save: async (args) => {
        try {
          return [null, { name: await deps.collector.save(args) }];
        } catch (e) {
          return errResult(e);
        }
      },
      clear: async () => {
        try {
          const cleared = deps.collector.clear();
          return [null, { cleared }];
        } catch (e) {
          return errResult(e);
        }
      },
    },
  });
}

import { CoreError, definePlugin } from "@ekrooh/bare/core";
import { type LogEntry, LOGS_VIEW_MAX_ENTRIES, logSpecs } from "@justus/core";
import type { LogCollector } from "./log-collector";

/** The collector surface the plugin needs (kept narrow so tests can stub it). */
export type LogCollectorLike = Pick<LogCollector, "view" | "clear">;

/** Byte budget for the `logs.view` result; the framed response header caps at 65535. */
export const LOGS_VIEW_MAX_BYTES = 48 * 1024;

export interface FitLogEntriesOptions {
  maxBytes: number;
}

/** Keeps the newest entries whose JSON fits in `options.maxBytes`, preserving order. */
export function fitLogEntries(entries: LogEntry[], options: FitLogEntriesOptions): LogEntry[] {
  const { maxBytes } = options;
  let bytes = 0;
  let start = entries.length;
  while (start > 0) {
    const size = Buffer.byteLength(JSON.stringify(entries[start - 1]), "utf8") + 1;
    if (bytes + size > maxBytes) break;
    bytes += size;
    start -= 1;
  }
  return start === 0 ? entries : entries.slice(start);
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

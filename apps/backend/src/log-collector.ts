/**
 * Debug-log collector for the justus worklet backend (issue #13).
 *
 * Captures the backend's own console output from the first line of startup into
 * a bounded in-memory ring buffer, persists a rotating JSONL to an app-private
 * directory, and serves it back over HTTP (`/__logs`). The log entry shape is
 * the decision-rich part every later observability slice consumes, so it is
 * committed here first.
 */

import { isAppEnded } from "./uncaught-log";

export type LogLevel = "debug" | "info" | "warn" | "error";

export const LOG_LEVELS: LogLevel[] = ["debug", "info", "warn", "error"];

export interface LogEntry {
  seq: number;
  ts: number;
  level: LogLevel;
  source: string;
  tag?: string;
  /** Links the lines of one piece of work. */
  trace?: string;
  message: string;
}

/** A line to keep. The collector numbers it, and dates it when `ts` is absent. */
export interface NewLine {
  level?: LogLevel;
  source: string;
  tag?: string;
  trace?: string;
  message: string;
  ts?: number;
}

/** A line of the backend's own, with the trace of the work it belongs to. */
export interface BackendLine {
  message: string;
  trace?: string;
  /** `info` when absent. */
  level?: LogLevel;
}

/** Which lines to take: this severity and above, from these sources (none named: all). */
export interface LogFilter {
  level?: LogLevel;
  sources?: string[];
}

export interface LogQuery {
  format?: "jsonl" | "text";
  tail?: number;
  level?: LogLevel;
}

/** Minimal fs surface the collector needs — node:fs and bare-fs both satisfy it. */
export interface FsLike {
  mkdirSync(p: string, opts?: { recursive?: boolean }): void;
  appendFileSync(p: string, data: string | Uint8Array): void;
  readFileSync(p: string, enc?: "utf8"): string;
  readdirSync(p: string): string[];
  statSync(p: string): { size: number };
  unlinkSync(p: string): void;
}

export interface PathLike {
  join(...parts: string[]): string;
}

export interface ConsoleLike {
  log: (...a: unknown[]) => void;
  info: (...a: unknown[]) => void;
  warn: (...a: unknown[]) => void;
  error: (...a: unknown[]) => void;
  debug: (...a: unknown[]) => void;
}

export interface LogCollectorOptions {
  /** Ring-buffer cap (default 1000). */
  maxEntries?: number;
  /** Reject a POST `/__logs` batch larger than this many bytes (default 256KB). */
  maxBatchBytes?: number;
  /** Rotate the on-disk JSONL once it exceeds this many bytes (default 1MB). */
  maxFileBytes?: number;
  /** Directory for the rotating JSONL. Empty = capture-only (no persistence). */
  dir?: string;
  /**
   * fs/path implementations. Required for on-disk persistence (the production
   * runtime passes the real `bare-fs`/`bare-path`); omitted for capture-only
   * use or tests. The module deliberately does NOT import bare at the top so
   * it loads under Node/vitest without a Bare runtime (see photo-store.ts's DI
   * seam).
   */
  fs?: FsLike;
  path?: PathLike;
  now?: () => number;
  targetConsole?: ConsoleLike;
}

export interface IngestResult {
  accepted: number;
  dropped: number;
  error?: string;
}

export interface LogCollector {
  append(partial: NewLine): LogEntry;
  /** Keeps one backend line and shows it on the console. */
  print(line: BackendLine): void;
  entries(): LogEntry[];
  /** Bounded, filterable snapshot for the `logs.view` plugin surface. */
  view(opts?: LogFilter & { tail?: number }): LogEntry[];
  /** Every kept line that passes, as text, one log file at a time: together they can be more than the worklet's memory. */
  textOfFiles(filter?: LogFilter): AsyncGenerator<string>;
  /** Writes `textOfFiles` to one file in `SAVED_LOGS_DIR` and answers with its name. The one before it goes. */
  save(filter?: LogFilter): Promise<string>;
  query(opts?: LogQuery): { contentType: string; body: string };
  ingestBatch(raw: unknown): IngestResult;
  /** Forgets every line, in memory and on disk. Returns entries cleared, and throws when a file could not be deleted. */
  clear(): number;
  installConsoleCapture(): boolean;
  setDir(dir: string): void;
  start(): void;
  stop(): void;
  readonly dropped: number;
  readonly captureInstalled: boolean;
  /** Max POST `/__logs` batch size in bytes (mirrored by the route's DoS guard). */
  readonly maxBatchBytes: number;
}

/** Inside the cache dir. The host apps share a file from here by its name. */
export const SAVED_LOGS_DIR = "saved-logs";
/** A start keeps this many of the newest log files, about 10 MB, and the one with the last error that ended the app. */
const MAX_FILES = 10;
const LOG_FILE = /^justus-log-\d+\.jsonl$/;

/** Lets the worklet answer others between two files. */
const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function passes(filter: LogFilter): (entry: LogEntry) => boolean {
  const min = filter.level ? LEVEL_RANK[filter.level] : 0;
  const sources = new Set(filter.sources);
  return (e) => LEVEL_RANK[e.level] >= min && (sources.size === 0 || sources.has(e.source));
}

const LEVEL_RANK: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
};

export function createLogCollector(options: LogCollectorOptions = {}): LogCollector {
  const maxEntries = options.maxEntries ?? 1000;
  const maxBatchBytes = options.maxBatchBytes ?? 256 * 1024;
  const maxFileBytes = options.maxFileBytes ?? 1024 * 1024;
  const fs = options.fs;
  const pathMod = options.path;
  const now = options.now ?? (() => Date.now());
  const target = options.targetConsole ?? (globalThis.console as unknown as ConsoleLike);

  const buffer: LogEntry[] = [];
  /** The last error that ended the app: shown also when newer lines pushed it out of the buffer. */
  let appEnded: LogEntry | undefined;
  let seq = 0;
  let dropped = 0;
  let captureInstalled = false;
  /** The console as it was before the capture: `print` writes here so it is not captured twice. */
  let realConsole: ConsoleLike | undefined;
  let dir: string | undefined = options.dir;
  let currentFile: string | undefined;
  let currentSize = 0;
  /** The last write may have been cut off, by the app's end or a full disk: the next line starts with a line break. */
  let isCutOff = false;
  let stopped = false;

  function nextSeq(): number {
    seq += 1;
    return seq;
  }

  function formatText(e: LogEntry): string {
    const t = new Date(e.ts).toISOString();
    const tag = e.tag ? ` [${e.tag}]` : "";
    return `${t} ${e.level.toUpperCase()}${tag} (${e.source}) ${e.message}`;
  }

  function persist(entry: LogEntry): void {
    if (!dir || !fs || !pathMod || stopped) return;
    try {
      const lineStart = isCutOff ? "\n" : "";
      const line = `${lineStart}${JSON.stringify(entry)}\n`;
      // Byte length, not code-unit length: appendFileSync writes UTF-8, so
      // sizing rotation/accounting in code units undercounts multi-byte entries
      // and makes currentSize drift from the real on-disk byte size (issue #154).
      const lineBytes = Buffer.byteLength(line, "utf8");
      if (currentFile && currentSize + lineBytes > maxFileBytes) rotate();
      if (!currentFile) {
        currentFile = pathMod.join(dir, `justus-log-${Date.now()}.jsonl`);
        currentSize = 0;
      }
      fs.appendFileSync(currentFile, line);
      currentSize += lineBytes;
      isCutOff = false;
    } catch {
      isCutOff = true;
      // Persistence is best-effort; never break the caller.
    }
  }

  function rotate(): void {
    if (!dir || !pathMod) return;
    currentFile = pathMod.join(dir, `justus-log-${Date.now()}.jsonl`);
    currentSize = 0;
  }

  function append(partial: NewLine): LogEntry {
    const entry: LogEntry = {
      seq: nextSeq(),
      ts: partial.ts ?? now(),
      level: partial.level ?? "info",
      source: partial.source,
      message: partial.message,
      ...(partial.tag !== undefined ? { tag: partial.tag } : {}),
    };
    if (partial.trace !== undefined) entry.trace = partial.trace;
    buffer.push(entry);
    if (isAppEnded(entry)) appEnded = entry;
    if (buffer.length > maxEntries) buffer.shift();
    persist(entry);
    return entry;
  }

  /** The buffer's lines that `keep` takes, the newest `tail` of them, and always the error that ended the app. */
  function select(keep: (entry: LogEntry) => boolean, tail: number | undefined): LogEntry[] {
    let rows = buffer.filter(keep);
    if (typeof tail === "number" && tail >= 0) rows = rows.slice(Math.max(0, rows.length - tail));
    if (!appEnded || !keep(appEnded) || rows.includes(appEnded)) return rows;
    return [appEnded, ...rows];
  }

  function entries(): LogEntry[] {
    return buffer.slice();
  }

  function view(opts: LogFilter & { tail?: number } = {}): LogEntry[] {
    return select(passes(opts), opts.tail);
  }

  /** The names of the log files, oldest first. */
  function logFiles(): string[] {
    if (!dir || !fs) return [];
    try {
      return fs
        .readdirSync(dir)
        .filter((name) => LOG_FILE.test(name))
        .sort();
    } catch {
      return [];
    }
  }

  /** The lines of one log file. A damaged line is left out, and a file that cannot be read has none. */
  function readLines(name: string): LogEntry[] {
    if (!dir || !fs || !pathMod) return [];
    let text: string;
    try {
      text = fs.readFileSync(pathMod.join(dir, name), "utf8");
    } catch {
      return [];
    }
    return text.split("\n").flatMap((line) => {
      try {
        const entry = JSON.parse(line) as LogEntry | null;
        const isWhole =
          typeof entry?.seq === "number" &&
          Number.isFinite(new Date(entry.ts).getTime()) &&
          LOG_LEVELS.includes(entry.level) &&
          typeof entry.message === "string";
        return isWhole ? [entry] : [];
      } catch {
        return [];
      }
    });
  }

  async function* textOfFiles(filter: LogFilter = {}): AsyncGenerator<string> {
    const files = logFiles();
    if (files.length === 0) {
      yield view(filter).map(formatText).join("\n") + "\n";
      return;
    }
    const keep = passes(filter);
    for (const name of files) {
      const lines = readLines(name).filter(keep).map(formatText);
      if (lines.length > 0) yield lines.join("\n") + "\n";
      await pause();
    }
  }

  function removeSaved(): void {
    if (!dir || !fs || !pathMod) return;
    const folder = pathMod.join(dir, SAVED_LOGS_DIR);
    try {
      for (const name of fs.readdirSync(folder)) fs.unlinkSync(pathMod.join(folder, name));
    } catch {
      // Nothing was saved.
    }
  }

  async function write(filter: LogFilter): Promise<string> {
    if (!dir || !fs || !pathMod) throw new Error("No folder to save the logs in");
    removeSaved();
    const folder = pathMod.join(dir, SAVED_LOGS_DIR);
    fs.mkdirSync(folder, { recursive: true });
    const name = `justus-logs-${new Date(now()).toISOString().slice(0, 19).replace(/[:T]/g, "-")}.txt`;
    const file = pathMod.join(folder, name);
    fs.appendFileSync(file, "");
    for await (const text of textOfFiles(filter)) fs.appendFileSync(file, text);
    return name;
  }

  let saving: Promise<string> = Promise.resolve("");
  function save(filter: LogFilter = {}): Promise<string> {
    // One after the other: a second tap must not remove the file the first one still writes.
    saving = saving.catch(() => "").then(() => write(filter));
    return saving;
  }

  /** Deletes these log files, and answers how many it could not. */
  function deleteFiles(names: string[]): number {
    let left = 0;
    for (const name of names) {
      try {
        if (dir && pathMod) fs?.unlinkSync(pathMod.join(dir, name));
      } catch {
        // The others still go.
        left += 1;
      }
    }
    return left;
  }

  function clear(): number {
    const cleared = buffer.length;
    buffer.length = 0;
    appEnded = undefined;
    const left = deleteFiles(logFiles());
    removeSaved();
    currentFile = undefined;
    currentSize = 0;
    if (left > 0) throw new Error(`Log files that could not be deleted: ${left}`);
    return cleared;
  }

  function query(opts: LogQuery = {}): { contentType: string; body: string } {
    const rows = select((e) => !opts.level || e.level === opts.level, opts.tail);
    const format = opts.format ?? "jsonl";
    if (format === "text") {
      return {
        contentType: "text/plain; charset=utf-8",
        body: rows.map(formatText).join("\n"),
      };
    }
    return {
      contentType: "application/x-ndjson",
      body: rows.map((e) => JSON.stringify(e)).join("\n"),
    };
  }

  function coerceLevel(v: unknown): LogLevel {
    return LOG_LEVELS.includes(v as LogLevel) ? (v as LogLevel) : "info";
  }

  function ingestBatch(raw: unknown): IngestResult {
    if (!Array.isArray(raw)) {
      return { accepted: 0, dropped: 0, error: "expected an array of log entries" };
    }
    if (raw.length === 0) {
      return { accepted: 0, dropped: 0, error: "empty batch" };
    }
    if (JSON.stringify(raw).length > maxBatchBytes) {
      dropped += raw.length;
      return { accepted: 0, dropped: raw.length, error: "batch exceeds size limit" };
    }
    let accepted = 0;
    let droppedInBatch = 0;
    for (const item of raw) {
      if (typeof item !== "object" || item === null) {
        droppedInBatch += 1;
        continue;
      }
      const o = item as Record<string, unknown>;
      if (typeof o.message !== "string") {
        droppedInBatch += 1;
        continue;
      }
      const source = typeof o.source === "string" && o.source ? o.source : "web";
      append({
        level: coerceLevel(o.level),
        source,
        tag: typeof o.tag === "string" ? o.tag : undefined,
        message: o.message,
      });
      accepted += 1;
    }
    dropped += droppedInBatch;
    return { accepted, dropped: droppedInBatch };
  }

  /** Uses the console from before the capture, so the line is kept once. A failing console is ignored. */
  function print(line: BackendLine): void {
    append({ source: "backend", ...line });
    try {
      (realConsole ?? target).log(line.message);
    } catch {
      // The entry is kept; a failing console must not break the caller.
    }
  }

  function installConsoleCapture(): boolean {
    if (captureInstalled) return true;
    try {
      const real: ConsoleLike = {
        log: target.log.bind(target),
        info: target.info.bind(target),
        warn: target.warn.bind(target),
        error: target.error.bind(target),
        debug: target.debug.bind(target),
      };
      const methodLevel: Record<keyof ConsoleLike, LogLevel> = {
        log: "info",
        info: "info",
        warn: "warn",
        error: "error",
        debug: "debug",
      };
      const wrap =
        (method: keyof ConsoleLike) =>
        (...args: unknown[]): void => {
          try {
            const message = args
              .map((a) => (typeof a === "string" ? a : safeStringify(a)))
              .join(" ");
            append({ level: methodLevel[method], source: "backend", message });
          } catch {
            // A collector failure must never break console output.
          }
          try {
            // Forward to the real console (dev terminal / e2e assertions stay
            // intact). Wrapped so a misbehaving console can't break boot.
            real[method].apply(target, args);
          } catch {
            // ignore
          }
        };
      realConsole = real;
      target.log = wrap("log");
      target.info = wrap("info");
      target.warn = wrap("warn");
      target.error = wrap("error");
      target.debug = wrap("debug");
      captureInstalled = true;
      return true;
    } catch {
      // Downgrade to passthrough: leave the real console untouched.
      return false;
    }
  }

  function loadPersisted(): void {
    if (!dir || !fs || !pathMod) return;
    try {
      fs.mkdirSync(dir, { recursive: true });
      removeSaved();
      const files = logFiles();
      if (files.length === 0) return;
      // A rotation produces multiple files; reseed the ring buffer from all of
      // them (oldest first) so history across rotations survives a restart.
      let endedFile: string | undefined;
      for (const f of files) {
        for (const e of readLines(f)) {
          buffer.push(e);
          if (e.seq > seq) seq = e.seq;
          if (isAppEnded(e)) {
            appEnded = e;
            endedFile = f;
          }
        }
        // After each file: the lines of all of them together can be more than the worklet's memory.
        if (buffer.length > maxEntries) buffer.splice(0, buffer.length - maxEntries);
      }
      const oldFiles = files.slice(0, -MAX_FILES);
      // One that cannot be deleted now is tried again at the next start.
      deleteFiles(oldFiles.filter((name) => name !== endedFile));
      const last = files[files.length - 1];
      currentFile = pathMod.join(dir, last);
      isCutOff = true;
      try {
        currentSize = fs.statSync(currentFile).size;
      } catch {
        currentSize = 0;
      }
    } catch {
      // Best-effort: a missing/unreadable log dir just means no history.
    }
  }

  function setDir(d: string): void {
    dir = d;
    if (captureInstalled) loadPersisted();
  }

  function start(): void {
    if (stopped) return;
    installConsoleCapture();
    if (dir) loadPersisted();
  }

  function stop(): void {
    stopped = true;
  }

  return {
    append,
    print,
    entries,
    view,
    textOfFiles,
    save,
    query,
    ingestBatch,
    clear,
    installConsoleCapture,
    setDir,
    start,
    stop,
    get dropped() {
      return dropped;
    },
    get captureInstalled() {
      return captureInstalled;
    },
    get maxBatchBytes() {
      return maxBatchBytes;
    },
  };
}

function safeStringify(a: unknown): string {
  if (a instanceof Error) return a.stack ?? `${a.name}: ${a.message}`;
  try {
    return JSON.stringify(a);
  } catch {
    return String(a);
  }
}

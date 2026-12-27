import type { LogEntry, LogLevel } from "@justus/core";
import { logKey } from "../machines/logs-machine";

/** What the log screen shows as one entry: the lines of one trace, or one line without a trace. */
export interface LogGroup {
  /** Stays the same while lines are added to the group. */
  key: string;
  /** The plain words of the newest line that has them. Absent: technical lines only. */
  sentence: string | undefined;
  /** Severity and time of the line the sentence is from, or of the newest line without one. */
  level: LogLevel;
  ts: number;
  /** All its lines, oldest first. */
  entries: LogEntry[];
}

/** A backend event line, `[p2p] <event> key=value ... | <sentence>`. A quoted value can hold ` | ` too. */
const EVENT_LINE = /^\[p2p\] (?:"(?:[^"\\]|\\.)*"|[^"])*? \| (?<sentence>.+)$/s;

/** The plain words at the end of a backend event line, if it has them. */
export function plainSentence(message: string): string | undefined {
  return EVENT_LINE.exec(message)?.groups?.sentence;
}

/** Groups lines (oldest first) by trace, newest group first. A line without a trace is a group of its own. */
export function groupLogEntries(entries: readonly LogEntry[]): LogGroup[] {
  const byKey = new Map<string, LogEntry[]>();
  for (const line of entries) {
    const key = line.trace === undefined ? logKey(line) : `trace:${line.trace}`;
    const lines = byKey.get(key);
    if (lines) lines.push(line);
    else byKey.set(key, [line]);
  }
  const groups = [...byKey].map(([key, lines]) => {
    const plain = lines.findLast((line) => plainSentence(line.message) !== undefined);
    const shown = plain ?? lines[lines.length - 1];
    return { key, shown, entries: lines };
  });
  groups.sort((a, b) => b.shown.ts - a.shown.ts || b.shown.seq - a.shown.seq);
  return groups.map(({ key, shown, entries: lines }) => ({
    key,
    sentence: plainSentence(shown.message),
    level: shown.level,
    ts: shown.ts,
    entries: lines,
  }));
}

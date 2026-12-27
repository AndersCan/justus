// @vitest-environment happy-dom
import { describe, expect, it } from "vite-plus/test";
import type { LogEntry } from "@justus/core";
import { groupLogEntries, plainSentence } from "./log-groups";
import { logKey } from "../machines/logs-machine";

function line(seq: number, extra: Partial<LogEntry> = {}): LogEntry {
  return {
    seq,
    ts: 1_700_000_000_000 + seq,
    level: "info",
    source: "backend",
    message: `message ${seq}`,
    ...extra,
  };
}

describe("plainSentence", () => {
  it("returns the words after the top-level ' | '", () => {
    expect(plainSentence("[p2p] connect.open peer=ab ms=5 | Connected to the other phone.")).toBe(
      "Connected to the other phone.",
    );
  });

  it("is undefined when there is no sentence", () => {
    expect(plainSentence("[p2p] lookup.done kind=announce ms=5")).toBeUndefined();
  });

  it("ignores ' | ' inside a quoted value", () => {
    expect(plainSentence('[p2p] x err="a | b"')).toBeUndefined();
  });

  it("returns the sentence when a quoted value holds ' | ' and a sentence follows", () => {
    expect(plainSentence('[p2p] x err="a | b" | Done.')).toBe("Done.");
  });

  it("is undefined for a line that does not start with '[p2p] '", () => {
    expect(plainSentence("plain line | with a bar")).toBeUndefined();
  });

  it("handles escaped quotes inside a quoted value", () => {
    expect(plainSentence('[p2p] x err="say \\" | no" | Real.')).toBe("Real.");
    expect(plainSentence('[p2p] x err="say \\" | no"')).toBeUndefined();
  });
});

describe("groupLogEntries", () => {
  it("returns an empty array for no lines", () => {
    expect(groupLogEntries([])).toEqual([]);
  });

  it("puts lines with the same trace in one group keyed trace:<trace>, in the order given", () => {
    const a = line(1, { trace: "abc123" });
    const b = line(2, { trace: "abc123" });
    const c = line(3, { trace: "zzz999" });
    const groups = groupLogEntries([a, b, c]);
    expect(groups.map((g) => ({ key: g.key, entries: g.entries }))).toStrictEqual([
      { key: "trace:zzz999", entries: [c] },
      { key: "trace:abc123", entries: [a, b] },
    ]);
  });

  it("gives a line without a trace a group of its own, keyed by logKey", () => {
    const solo = line(7);
    expect(groupLogEntries([solo])).toStrictEqual([
      { key: logKey(solo), level: "info", sentence: undefined, ts: solo.ts, entries: [solo] },
    ]);
  });

  it("takes sentence, level and ts from the newest of several lines with a sentence", () => {
    const older = line(1, {
      trace: "t1",
      level: "info",
      message: "[p2p] connect.attempt peer=ab | Older words.",
    });
    const newest = line(5, {
      trace: "t1",
      level: "warn",
      message: "[p2p] connect.error peer=ab | Newer words.",
    });
    const plainNewer = line(9, { trace: "t1", level: "debug", message: "technical only" });
    const [group] = groupLogEntries([older, newest, plainNewer]);
    expect(group).toStrictEqual({
      key: "trace:t1",
      sentence: "Newer words.",
      level: "warn",
      ts: newest.ts,
      entries: [older, newest, plainNewer],
    });
  });

  it("has no sentence, and level and ts of the newest line, when no line has a sentence", () => {
    const first = line(1, { trace: "t2", level: "error" });
    const last = line(2, { trace: "t2", level: "debug" });
    const [group] = groupLogEntries([first, last]);
    expect(group).toStrictEqual({
      key: "trace:t2",
      sentence: undefined,
      level: "debug",
      ts: last.ts,
      entries: [first, last],
    });
  });

  it("orders groups newest first by the line that gave ts", () => {
    const oldSolo = line(1);
    const traced = line(2, { trace: "tr" });
    const newSolo = line(3);
    const keys = groupLogEntries([oldSolo, traced, newSolo]).map((g) => g.key);
    expect(keys).toEqual([logKey(newSolo), "trace:tr", logKey(oldSolo)]);
  });

  it("breaks ts ties by seq, newest first", () => {
    const low = { ...line(1), ts: 1000 };
    const high = { ...line(2), ts: 1000 };
    const keys = groupLogEntries([low, high]).map((g) => g.key);
    expect(keys).toEqual([logKey(high), logKey(low)]);
  });
});

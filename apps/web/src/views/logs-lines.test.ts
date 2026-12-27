// @vitest-environment happy-dom
import { describe, expect, it } from "vite-plus/test";
import { render } from "lit-html";
import type { LogEntry } from "@justus/core";
import { logGroups, severityClasses } from "./logs";
import { groupLogEntries } from "./log-groups";

interface LineOptions {
  trace?: string;
  level?: LogEntry["level"];
  message?: string;
}

interface ShowOptions {
  entries: LogEntry[];
}

function lineAt(seq: number, options: LineOptions = {}): LogEntry {
  return {
    seq,
    ts: 1_700_000_000_000 + seq,
    level: options.level ?? "info",
    source: "web",
    message: options.message ?? `message ${seq}`,
    ...(options.trace === undefined ? {} : { trace: options.trace }),
  };
}

function seqLines(seqs: number[]): LogEntry[] {
  return seqs.map((seq) => lineAt(seq));
}

function keyOf(seq: number): string {
  const ts = 1_700_000_000_000 + seq;
  return `${seq}:${ts}`;
}

function rowsByKey(root: HTMLElement): Map<string, HTMLElement> {
  const rows = new Map<string, HTMLElement>();
  for (const row of root.querySelectorAll<HTMLElement>("[data-log-key]")) {
    rows.set(row.dataset.logKey ?? "", row);
  }
  return rows;
}

function showEntries(root: HTMLElement, options: ShowOptions): void {
  render(logGroups(groupLogEntries(options.entries)), root);
}

function detailsIn(root: HTMLElement): HTMLDetailsElement {
  const found = root.querySelector("details");
  if (!(found instanceof HTMLDetailsElement)) throw new Error("expected a details element");
  return found;
}

describe("logGroups", () => {
  it("a new line adds one row and leaves the others alone", () => {
    const root = document.createElement("div");
    showEntries(root, { entries: seqLines([1, 2, 3]) });
    const before = rowsByKey(root);
    const row2 = before.get(keyOf(2));
    const lineNode = row2?.querySelector(".font-mono");
    showEntries(root, { entries: seqLines([1, 2, 3, 4]) });
    const after = rowsByKey(root);
    expect([...after.keys()]).toEqual([keyOf(4), keyOf(3), keyOf(2), keyOf(1)]);
    expect(after.get(keyOf(2))).toBe(row2);
    expect(after.get(keyOf(2))?.querySelector(".font-mono")).toBe(lineNode);
    expect(lineNode?.textContent?.trim().endsWith("message 2")).toBe(true);
  });

  it("drops only the oldest row at the cap", () => {
    const root = document.createElement("div");
    showEntries(root, { entries: seqLines([1, 2, 3, 4]) });
    const before = rowsByKey(root);
    showEntries(root, { entries: seqLines([2, 3, 4]) });
    const after = rowsByKey(root);
    expect([...after.keys()]).toEqual([keyOf(4), keyOf(3), keyOf(2)]);
    expect(after.get(keyOf(2))).toBe(before.get(keyOf(2)));
    expect(after.get(keyOf(3))).toBe(before.get(keyOf(3)));
    expect(after.get(keyOf(4))).toBe(before.get(keyOf(4)));
  });

  it("keeps surviving rows when a filter hides some", () => {
    const root = document.createElement("div");
    showEntries(root, { entries: seqLines([1, 2, 3, 4]) });
    const before = rowsByKey(root);
    showEntries(root, { entries: seqLines([2, 4]) });
    const after = rowsByKey(root);
    expect([...after.keys()]).toEqual([keyOf(4), keyOf(2)]);
    expect(after.get(keyOf(2))).toBe(before.get(keyOf(2)));
    expect(after.get(keyOf(4))).toBe(before.get(keyOf(4)));
  });

  it("marks each row for the fade-in", () => {
    const root = document.createElement("div");
    showEntries(root, { entries: seqLines([1, 2]) });
    expect(root.querySelectorAll(".justus-log-line")).toHaveLength(2);
  });

  it("a group with a sentence shows it outside the technical lines, all lines inside a details", () => {
    const root = document.createElement("div");
    showEntries(root, {
      entries: [
        lineAt(1, { trace: "t1", message: "[p2p] connect.attempt peer=ab" }),
        lineAt(2, {
          trace: "t1",
          level: "warn",
          message: "[p2p] connect.error peer=ab why=no-answer | The other phone did not answer.",
        }),
      ],
    });
    const details = detailsIn(root);
    const summary = details.querySelector("summary");
    expect(summary?.textContent?.trim().startsWith("The other phone did not answer.")).toBe(true);
    expect(summary?.querySelectorAll(".font-mono")).toHaveLength(0);
    expect(details.querySelectorAll(".font-mono")).toHaveLength(2);
    expect(details.open).toBe(false);
  });

  it("an opened details stays open, same node, when the group gets another line", () => {
    const root = document.createElement("div");
    const first = [
      lineAt(1, { trace: "t1", message: "[p2p] connect.attempt peer=ab" }),
      lineAt(2, {
        trace: "t1",
        message: "[p2p] connect.open peer=ab | Connected to the other phone.",
      }),
    ];
    showEntries(root, { entries: first });
    const details = detailsIn(root);
    details.open = true;
    showEntries(root, {
      entries: [...first, lineAt(3, { trace: "t1", message: "[p2p] conn.close peer=ab" })],
    });
    expect(detailsIn(root)).toBe(details);
    expect(details.open).toBe(true);
    expect(details.querySelectorAll(".font-mono")).toHaveLength(3);
  });

  it("a warn group has the warn border class and an info group the ok class", () => {
    const warnRoot = document.createElement("div");
    showEntries(warnRoot, {
      entries: [
        lineAt(1, {
          trace: "w",
          level: "warn",
          message: "[p2p] connect.error | The other phone did not answer.",
        }),
      ],
    });
    const warnDetails = detailsIn(warnRoot);
    for (const cls of severityClasses("warn").split(" ")) {
      expect(warnDetails.classList).toContain(cls);
    }

    const infoRoot = document.createElement("div");
    showEntries(infoRoot, {
      entries: [
        lineAt(2, {
          trace: "i",
          level: "info",
          message: "[p2p] connect.open | Connected to the other phone.",
        }),
      ],
    });
    const infoDetails = detailsIn(infoRoot);
    for (const cls of severityClasses("info").split(" ")) {
      expect(infoDetails.classList).toContain(cls);
    }
  });

  it("a group without a sentence shows its lines with no details", () => {
    const root = document.createElement("div");
    showEntries(root, {
      entries: [
        lineAt(1, { trace: "x", message: "[p2p] lookup.done kind=announce ms=5" }),
        lineAt(2, { trace: "x", message: "[p2p] lookup.done kind=announce ms=6" }),
      ],
    });
    expect(root.querySelectorAll("details")).toHaveLength(0);
    expect(root.querySelectorAll(".font-mono")).toHaveLength(2);
  });
});

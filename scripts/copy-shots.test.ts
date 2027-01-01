import {
  assignScreens,
  boardFor,
  boardIndex,
  boardText,
  indexRow,
  leafLines,
  parseArgs,
  selectEntries,
  unreachableReason,
} from "./copy-shots-lib.ts";
import { describe, expect, test } from "vite-plus/test";

const cat = {
  a: { text: "A", status: "draft", where: "w", who: "u", screen: "" },
  b: { text: "B", status: "approved", where: "w", who: "u", screen: "help" },
  c: { text: "C", status: "draft", where: "w", who: "u", screen: "help" },
};

describe("copy:shots", () => {
  test("reads flags and rejects bad ones", () => {
    expect(parseArgs(["--status", "draft", "--id", "a"])).toMatchObject({
      status: "draft",
      id: "a",
    });
    expect(parseArgs(["--assign"]).assign).toBe(true);
    expect(parseArgs(["--status"]).error).toBeTruthy();
    expect(parseArgs(["--status", "nope"]).error).toBeTruthy();
    expect(parseArgs(["--wat"]).error).toBeTruthy();
  });

  test("selects by status and id, in catalogue order", () => {
    expect(selectEntries(cat, {}).map((e: { id: string }) => e.id)).toEqual(["a", "b", "c"]);
    expect(selectEntries(cat, { status: "draft" }).map((e: { id: string }) => e.id)).toEqual([
      "a",
      "c",
    ]);
    expect(selectEntries(cat, { status: "draft", id: "b" })).toEqual([]);
  });

  test("an index row has a png or a reason, never silence", () => {
    const e = { id: "a", ...cat.a };
    expect(indexRow(e, { png: "x.png" })).toMatchObject({ png: "x.png" });
    expect(indexRow(e, { reason: "r" })).toMatchObject({ png: "not reachable", reason: "r" });
  });

  test("names why an entry has no shot", () => {
    const scenarios = { help: {} };
    expect(unreachableReason({ screen: "" }, { scenarios, shown: false })).toMatch(/no screen/);
    expect(unreachableReason({ screen: "zzz" }, { scenarios, shown: true })).toMatch(/unknown/);
    expect(unreachableReason({ screen: "help" }, { scenarios, shown: false })).toMatch(
      /does not show/,
    );
    expect(unreachableReason({ screen: "help" }, { scenarios, shown: true })).toBeUndefined();
  });

  test("assigns the first scenario that showed an entry", () => {
    const next = assignScreens(cat, { gallery: new Set(["a"]), help: new Set(["a", "b"]) });
    expect(next.a.screen).toBe("gallery");
    expect(next.b.screen).toBe("help");
    expect(next.c.screen).toBe("");
  });

  test("writes a screen's visible text with its ids in braces", () => {
    expect(boardText([{ text: "  Save\n  album ", id: "a.save" }])).toBe("Save album {a.save}\n");
    expect(boardText([])).toBe("");
  });

  test("indexes each board with the route it was reached at", () => {
    const index = boardIndex([
      { screen: "help", path: "/help", fresh: false },
      { screen: "welcome", path: "/welcome", fresh: true },
    ]);
    expect(index).toBe(
      [
        "# Boards",
        "",
        "## help",
        "",
        "- Reached at `/help` on the sample album",
        "- Files: `help.png` (the screen), `help.txt` (its visible text, ids in {braces})",
        "",
        "## welcome",
        "",
        "- Reached at `/welcome` on an empty worklet, from the welcome flow",
        "- Files: `welcome.png` (the screen), `welcome.txt` (its visible text, ids in {braces})",
        "",
      ].join("\n"),
    );
  });

  test("keeps only visible leaf copy ids, in page order", () => {
    const lines = leafLines([
      { text: "Outer", id: "a.outer", visible: true, hasIdChild: true },
      { text: "Inner", id: "a.inner", visible: true, hasIdChild: false },
      { text: "Hidden", id: "a.hidden", visible: false, hasIdChild: false },
      { text: "Last", id: "a.last", visible: true, hasIdChild: false },
    ]);
    expect(lines).toEqual([
      { text: "Inner", id: "a.inner" },
      { text: "Last", id: "a.last" },
    ]);
    expect(leafLines([])).toEqual([]);
  });

  test("marks a board fresh only when its scenario is fresh", () => {
    expect(boardFor("welcome", { path: "/welcome", scenario: { fresh: true } })).toEqual({
      screen: "welcome",
      path: "/welcome",
      fresh: true,
    });
    expect(boardFor("help", { path: "/help", scenario: {} })).toEqual({
      screen: "help",
      path: "/help",
      fresh: false,
    });
    expect(boardFor("help", { path: "/help", scenario: { fresh: false } }).fresh).toBe(false);
  });
});

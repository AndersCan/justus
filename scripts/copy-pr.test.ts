import { describe, expect, test } from "vite-plus/test";
import { readEdits } from "../apps/web/copy-edits-plugin.ts";
// @ts-expect-error plain script without type declarations
import { applyEdits, catalogueText, prBody, prTitle } from "./copy-pr-lib.mjs";

const main = {
  first: { text: "Old one", status: "draft", where: "w" },
  second: { text: "Old two", status: "draft", where: "w" },
  third: { text: "Three", status: "approved", where: "w" },
};

describe("applyEdits", () => {
  test("applies an edit whose old text is still on main, and approves it", () => {
    const editsFile = { version: 1, edits: { first: { old: "Old one", new: "New one" } } };
    expect(applyEdits(main, { editsFile })).toEqual({
      next: { ...main, first: { text: "New one", status: "approved", where: "w" } },
      applied: [{ id: "first", old: "Old one", new: "New one" }],
      skipped: [],
    });
  });

  test("skips an id that is gone from en.json", () => {
    const editsFile = { version: 1, edits: { gone: { old: "x", new: "y" } } };
    expect(applyEdits(main, { editsFile })).toEqual({
      next: main,
      applied: [],
      skipped: [{ id: "gone", reason: "gone from en.json" }],
    });
  });

  test("skips an edit when main changed the text since it was edited", () => {
    const editsFile = { version: 1, edits: { second: { old: "Old two", new: "New two" } } };
    const changed = { ...main, second: { text: "Someone else", status: "draft", where: "w" } };
    expect(applyEdits(changed, { editsFile })).toEqual({
      next: changed,
      applied: [],
      skipped: [
        { id: "second", reason: 'changed on main since you edited it (now: "Someone else")' },
      ],
    });
  });

  test("counts an edit as applied when main already has the new text", () => {
    const editsFile = { version: 1, edits: { third: { old: "Three", new: "Trois" } } };
    const alreadyNew = { ...main, third: { text: "Trois", status: "draft", where: "w" } };
    expect(applyEdits(alreadyNew, { editsFile })).toEqual({
      next: { ...alreadyNew, third: { text: "Trois", status: "approved", where: "w" } },
      applied: [{ id: "third", old: "Three", new: "Trois" }],
      skipped: [],
    });
  });

  test("keeps key order and writes 2-space JSON with one trailing newline", () => {
    const editsFile = { version: 1, edits: { first: { old: "Old one", new: "New one" } } };
    const { next } = applyEdits(main, { editsFile });
    expect(Object.keys(next)).toEqual(["first", "second", "third"]);
    const text = catalogueText(next);
    expect(text.endsWith("}\n")).toBe(true);
    expect(text.endsWith("\n\n")).toBe(false);
    expect(text.startsWith('{\n  "first": {')).toBe(true);
  });
});

describe("prTitle", () => {
  test("singular and plural", () => {
    expect(prTitle(1)).toBe("Approve reviewed copy (1 string)");
    expect(prTitle(2)).toBe("Approve reviewed copy (2 strings)");
  });
});

describe("prBody", () => {
  test("a table of id, old and new, then the skipped edits", () => {
    const applied = [{ id: "a", old: "One | two", new: "Uno" }];
    const skipped = [{ id: "b", reason: "gone from en.json" }];
    expect(prBody(applied, { skipped })).toBe(
      [
        "| id | old | new |",
        "| --- | --- | --- |",
        "| a | One \\| two | Uno |",
        "",
        "Not included:",
        "",
        "- b: gone from en.json",
        "",
      ].join("\n"),
    );
  });

  test("no skipped list when every edit applied", () => {
    const body = prBody([{ id: "a", old: "A", new: "B" }], { skipped: [] });
    expect(body).toBe("| id | old | new |\n| --- | --- | --- |\n| a | A | B |\n");
  });
});

describe("readEdits", () => {
  test("refuses a file of version 2", () => {
    const raw = JSON.stringify({ version: 2, edits: {} });
    const result = readEdits(raw);
    expect(result).toEqual({ left: "Unknown .copy-edits.json version 2: update justus" });
  });

  test("an absent file is empty", () => {
    expect(readEdits(undefined)).toEqual({ right: { version: 1, edits: {} } });
  });
});

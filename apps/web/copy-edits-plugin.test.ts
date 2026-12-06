import { describe, expect, it } from "vite-plus/test";
import { applyEdits, readEdits, recordEdit, type EditsFile } from "./copy-edits-plugin";

const catalogue = {
  a: { text: "Skip" },
  b: { text: "Hi {name}" },
};
const empty: EditsFile = { version: 1, edits: {} };

describe("readEdits", () => {
  it("is empty when there is no file", () => {
    expect(readEdits(undefined)).toEqual(empty);
  });

  it("refuses an unknown version", () => {
    expect(() => readEdits(JSON.stringify({ version: 2, edits: {} }))).toThrow(
      "Unknown .copy-edits.json version 2: update justus",
    );
  });
});

describe("recordEdit", () => {
  it("saves the old and the new text", () => {
    const next = recordEdit(empty, { ids: ["a"], text: "Later", catalogue });
    expect(next.edits).toEqual({ a: { old: "Skip", new: "Later" } });
  });

  it("keeps the first old text across later edits", () => {
    const once = recordEdit(empty, { ids: ["a"], text: "Later", catalogue });
    const twice = recordEdit(once, { ids: ["a"], text: "Next", catalogue });
    expect(twice.edits.a).toEqual({ old: "Skip", new: "Next" });
  });

  it("removes the id when the text is put back to the original", () => {
    const once = recordEdit(empty, { ids: ["a"], text: "Later", catalogue });
    const back = recordEdit(once, { ids: ["a"], text: "Skip", catalogue });
    expect(back.edits).toEqual({});
  });

  it("refuses an unknown id, empty text, long text and braces", () => {
    expect(() => recordEdit(empty, { ids: ["zzz"], text: "x", catalogue })).toThrow(
      "Unknown copy id: zzz",
    );
    expect(() => recordEdit(empty, { ids: ["a"], text: "  ", catalogue })).toThrow("Text is empty");
    expect(() => recordEdit(empty, { ids: ["a"], text: "x".repeat(501), catalogue })).toThrow(
      "longer than 500",
    );
    expect(() => recordEdit(empty, { ids: ["a"], text: "Hi {name}", catalogue })).toThrow("brace");
  });
});

describe("applyEdits", () => {
  it("puts saved text in place of the catalogue text, and leaves the rest", () => {
    const file = recordEdit(empty, { ids: ["a"], text: "Later", catalogue });
    expect(applyEdits(catalogue, file)).toEqual({ a: { text: "Later" }, b: { text: "Hi {name}" } });
  });
});

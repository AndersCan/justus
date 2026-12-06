import { describe, expect, it } from "vite-plus/test";
import { isCatalogue, isEditRequest, isEditsFile, isRecord } from "./is-copy-edits.ts";

describe("isRecord", () => {
  it("accepts objects and refuses primitives and arrays", () => {
    expect(isRecord({})).toBe(true);
    expect(isRecord("x")).toBe(false);
    expect(isRecord(undefined)).toBe(false);
    expect(isRecord([])).toBe(false);
  });
});

describe("isEditsFile", () => {
  it("accepts version 1 with string old and new", () => {
    expect(isEditsFile({ version: 1, edits: { a: { old: "Skip", new: "Later" } } })).toBe(true);
  });

  it("refuses a value that is not an object, or an edits list that is an array", () => {
    expect(isEditsFile("edits")).toBe(false);
    expect(isEditsFile({ version: 1, edits: [] })).toBe(false);
  });

  it("refuses an edit entry that is not an object", () => {
    expect(isEditsFile({ version: 1, edits: { a: "Skip" } })).toBe(false);
    expect(isEditsFile({ version: 1, edits: { a: 1 } })).toBe(false);
  });

  it("refuses another version, a missing edits map, or a non-string text", () => {
    expect(isEditsFile({ version: 2, edits: {} })).toBe(false);
    expect(isEditsFile({ version: 1 })).toBe(false);
    expect(isEditsFile({ version: 1, edits: { a: { old: "Skip", new: 3 } } })).toBe(false);
  });

  it("refuses a JSON null edit entry", () => {
    expect(isEditsFile(JSON.parse('{"version":1,"edits":{"a":null}}'))).toBe(false);
  });
});

describe("isCatalogue", () => {
  it("accepts entries with a text string", () => {
    expect(isCatalogue({ a: { text: "Skip" } })).toBe(true);
  });

  it("refuses a value that is not an object", () => {
    expect(isCatalogue("Skip")).toBe(false);
  });

  it("refuses an entry that is not an object", () => {
    expect(isCatalogue({ a: "Skip" })).toBe(false);
  });

  it("refuses a JSON null entry", () => {
    expect(isCatalogue(JSON.parse('{"a":null}'))).toBe(false);
  });

  it("refuses an entry without text", () => {
    expect(isCatalogue({ a: { status: "approved" } })).toBe(false);
  });
});

describe("isEditRequest", () => {
  it("accepts string ids and a string text", () => {
    expect(isEditRequest({ ids: ["a", "b"], text: "Later" })).toBe(true);
  });

  it("refuses a value that is not an object", () => {
    expect(isEditRequest("Later")).toBe(false);
  });

  it("refuses non-string ids or a missing text", () => {
    expect(isEditRequest({ ids: [1], text: "Later" })).toBe(false);
    expect(isEditRequest({ ids: ["a"] })).toBe(false);
    expect(isEditRequest({ ids: "a", text: "Later" })).toBe(false);
  });
});

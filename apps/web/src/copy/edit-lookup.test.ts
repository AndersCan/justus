import { describe, expect, it } from "vite-plus/test";
import { editableIds } from "./edit-lookup";

describe("editableIds", () => {
  it("lists every id whose text equals the clicked text", () => {
    const catalogue = { a: { text: "Skip" }, b: { text: "Skip" }, c: { text: "Later" } };
    expect(editableIds("Skip", { catalogue })).toEqual(["a", "b"]);
  });

  it("compares the trimmed text", () => {
    expect(editableIds("  Skip \n", { catalogue: { a: { text: "Skip" } } })).toEqual(["a"]);
  });

  it("returns nothing for blank text", () => {
    expect(editableIds("   ", { catalogue: { a: { text: "" } } })).toEqual([]);
  });

  it("never lists a store id", () => {
    const catalogue = { "store.buy": { text: "Buy" }, a: { text: "Buy" } };
    expect(editableIds("Buy", { catalogue })).toEqual(["a"]);
  });

  it("does not offer text with a placeholder", () => {
    expect(editableIds("Hi Ann", { catalogue: { g: { text: "Hi {name}" } } })).toEqual([]);
  });

  it("uses the enclosing span id when there is one, and only if its text matches", () => {
    const catalogue = { a: { text: "Skip" }, b: { text: "Skip" } };
    expect(editableIds("Skip", { catalogue, spanId: "a" })).toEqual(["a"]);
    expect(editableIds("Later", { catalogue, spanId: "a" })).toEqual([]);
  });

  it("does not offer a span id whose text has a placeholder", () => {
    const catalogue = { g: { text: "Hi {name}" } };
    expect(editableIds("Hi Ann", { catalogue, spanId: "g" })).toEqual([]);
  });

  it("does not offer a span id that is not in the catalogue", () => {
    expect(editableIds("Skip", { catalogue: { a: { text: "Skip" } }, spanId: "zzz" })).toEqual([]);
  });

  it("never offers a store.* id for a clicked span", () => {
    const catalogue = { "store.title": { text: "Justus" }, a: { text: "Skip" } };
    expect(editableIds("Justus", { catalogue, spanId: "store.title" })).toEqual([]);
    expect(editableIds("Skip", { catalogue, spanId: "a" })).toEqual(["a"]);
  });
});

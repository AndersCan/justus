import { describe, expect, it } from "vite-plus/test";
import { refusalFor, saveFailure } from "./edit-mode";

describe("refusalFor", () => {
  it("refuses text that no catalogue id owns", () => {
    expect(refusalFor(0)).toMatch(/^Not editable here/);
  });

  it("refuses text shared by several ids and names the count", () => {
    expect(refusalFor(2)).toBe("This text is shared by 2 copy ids; edit it in the copy review.");
  });

  it("allows an edit when exactly one id owns the text", () => {
    expect(refusalFor(1)).toBeUndefined();
  });
});

describe("saveFailure", () => {
  it("names the server's error when it sent one", () => {
    expect(saveFailure({ reason: 500, body: { error: "disk full" } })).toBe(
      "Not saved (disk full). Fix the text and press Enter, or Escape.",
    );
  });

  it("falls back to the status when the body has no error", () => {
    expect(saveFailure({ reason: 500, body: "<html>" })).toMatch(/^Not saved \(500\)\./);
  });

  it("says a network failure without a status", () => {
    expect(saveFailure({ reason: "network error" })).toMatch(/^Not saved \(network error\)\./);
  });
});

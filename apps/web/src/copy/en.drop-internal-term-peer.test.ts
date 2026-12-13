import { describe, expect, it } from "vite-plus/test";
import en from "./en.json";

describe("store full description", () => {
  it("does not use the internal term peer", () => {
    const text = en["store.full_description"].text;
    expect(text).not.toMatch(/\bpeer\b/i);
  });
});

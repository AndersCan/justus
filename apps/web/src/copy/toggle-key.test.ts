import { describe, expect, it } from "vite-plus/test";
import { isToggleKey } from "./toggle-key";

const press = { code: "KeyE", altKey: true, repeat: false };

describe("isToggleKey", () => {
  it("accepts Alt+E pressed once", () => {
    expect(isToggleKey(press)).toBe(true);
  });

  it("refuses the E key without Alt", () => {
    expect(isToggleKey({ ...press, altKey: false })).toBe(false);
  });

  it("refuses another key with Alt", () => {
    expect(isToggleKey({ ...press, code: "KeyQ" })).toBe(false);
  });

  it("refuses a held key, so auto-repeat does not toggle twice", () => {
    expect(isToggleKey({ ...press, repeat: true })).toBe(false);
  });
});

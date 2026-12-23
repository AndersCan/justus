import { describe, expect, test } from "vite-plus/test";
import { cleanPeerText } from "./peer-text";

describe("cleanPeerText", () => {
  test("keeps visible text and trims it", () => {
    expect(cleanPeerText("  Ann  ", 80)).toBe("Ann");
  });

  test("cuts to the code point limit without splitting a pair", () => {
    expect(cleanPeerText("a😀b", 2)).toBe("a😀");
  });

  test("returns empty when only hidden characters remain", () => {
    expect(cleanPeerText("​‮", 80)).toBe("");
  });
});

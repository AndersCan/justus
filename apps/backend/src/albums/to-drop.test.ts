import { describe, expect, it } from "vite-plus/test";
import { withoutDropped } from "./to-drop.ts";

describe("withoutDropped", () => {
  it("takes off the sender's phone and keeps the others, also one with no identity", () => {
    const list = { k1: { name: "Ben", identity: "b" }, k2: { name: "Cy" } };
    expect(withoutDropped(list, "b")).toEqual({ k2: { name: "Cy" } });
    expect(withoutDropped(list, "z")).toEqual(list);
  });

  it("is undefined once nobody is left", () => {
    expect(withoutDropped({ k1: { name: "Ben", identity: "b" } }, "b")).toBeUndefined();
    expect(withoutDropped(undefined, "b")).toBeUndefined();
  });
});

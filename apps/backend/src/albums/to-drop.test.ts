import { describe, expect, it } from "vite-plus/test";
import { parseToDrop, withoutDropped } from "./to-drop.ts";

describe("withoutDropped", () => {
  it("takes off the sender's phone and keeps the others", () => {
    const list = { k1: { name: "Ben", identity: "b" }, k2: { name: "Cy", identity: "c" } };
    expect(withoutDropped(list, "b")).toEqual({ k2: { name: "Cy", identity: "c" } });
    expect(withoutDropped(list, "z")).toEqual(list);
  });

  it("is undefined once nobody is left", () => {
    expect(withoutDropped({ k1: { name: "Ben", identity: "b" } }, "b")).toBeUndefined();
    expect(withoutDropped(undefined, "b")).toBeUndefined();
  });
});

describe("parseToDrop", () => {
  it("keeps entries a phone can take off again and drops the rest", () => {
    const identity = "ab".repeat(32);
    const saved = {
      k1: { name: "Ben", identity },
      k2: { name: 7, identity },
      k3: { name: "Cy" },
      k4: { name: "Di", identity: "zz" },
      k5: null,
    };
    expect(parseToDrop(saved)).toEqual({
      k1: { name: "Ben", identity },
      k2: { name: "", identity },
    });
    expect(parseToDrop({})).toEqual({});
  });
});

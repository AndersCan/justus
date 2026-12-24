import { describe, expect, it } from "vite-plus/test";
import { withoutFutureTimes } from "./future-times";

const NOW = 1_000;
const DORA = { name: "Dora", at: 5_000 };

describe("withoutFutureTimes", () => {
  it("puts what a clock that ran ahead saved just before now, so a link made now is newer than the Remove", () => {
    const old = { from: 10, to: 9_000 };
    const ahead = { from: 4_000, to: 9_001 };
    const saved = {
      invite: { code: "c", links: [old, ahead] },
      removals: { dora: DORA },
      unknownRemovals: { key: DORA },
    };
    const settled = { name: "Dora", at: 999 };
    expect(withoutFutureTimes(saved, { now: NOW })).toEqual({
      invite: { code: "c", links: [old, { from: 998, to: 9_001 }] },
      removals: { dora: settled },
      unknownRemovals: { key: settled },
    });
  });

  it("keeps the order: a link from before the Remove stays older, one from after it stays newer", () => {
    const [before, after] = [4_999, 5_001].map((from) => ({ from, to: 9_000 }));
    const last = { from: 999, to: 9_002 };
    const saved = {
      invite: { code: "c", links: [last, before, after] },
      removals: { dora: DORA },
    };
    expect(withoutFutureTimes(saved, { now: NOW })).toEqual({
      invite: {
        code: "c",
        links: [
          { from: 996, to: 9_002 },
          { from: 997, to: 9_000 },
          { from: 999, to: 9_000 },
        ],
      },
      removals: { dora: { name: "Dora", at: 998 } },
    });
  });

  it("changes nothing that is past, and adds nothing", () => {
    const saved = { invite: { code: "c", owner: "o" }, removals: { dora: { name: "D", at: 5 } } };
    expect(withoutFutureTimes(saved, { now: NOW })).toEqual(saved);
  });
});

import { describe, expect, it } from "vite-plus/test";
import {
  dropOwed,
  holdDeclined,
  holdDeclinedFriend,
  holdOwed,
  liveOwed,
  MAX_OFFERS_PER_SENDER,
  MAX_OWED_PER_ALBUM,
  OFFER_HOLD_MS,
  withoutDeclinedFriend,
} from "../../src/membership/offers.ts";

describe("waiting friend invites", () => {
  it("holds an invite since now", () => {
    expect(holdOwed(undefined, "a", 5)).toEqual({ a: 5 });
  });

  it("holding again restarts the wait", () => {
    expect(holdOwed({ a: 1 }, "a", 9)).toEqual({ a: 9 });
  });

  it("past the cap the oldest goes", () => {
    const full = Object.fromEntries(
      Array.from({ length: MAX_OWED_PER_ALBUM }, (_, i) => [`k${i}`, i + 1]),
    );
    const next = holdOwed(full, "new", 100);
    expect(Object.keys(next)).toHaveLength(MAX_OWED_PER_ALBUM);
    expect(next.k0).toBeUndefined();
    expect(next.new).toBe(100);
  });

  it("expires exactly at 7 days", () => {
    const now = 10 * OFFER_HOLD_MS;
    expect(liveOwed({ a: now - OFFER_HOLD_MS }, now)).toEqual({});
    expect(liveOwed({ a: now - OFFER_HOLD_MS + 1 }, now)).toEqual({ a: now - OFFER_HOLD_MS + 1 });
    expect(liveOwed(undefined, now)).toEqual({});
  });

  it("drops a time far in the future (clock jump)", () => {
    expect(liveOwed({ a: 1 + OFFER_HOLD_MS + 1 }, 1)).toEqual({});
  });

  it("drops one identity, and nothing is left as undefined", () => {
    expect(dropOwed({ a: 1 }, "a")).toBeUndefined();
    expect(dropOwed({ a: 1, b: 2 }, "a")).toEqual({ b: 2 });
    expect(dropOwed(undefined, "a")).toBeUndefined();
  });
});

describe("declined invites kept by the friend", () => {
  it("holds a code once per owner, and past the cap that owner's oldest goes", () => {
    let held = holdDeclined([], { code: "c0", owner: "b" });
    for (let index = 0; index <= MAX_OFFERS_PER_SENDER; index++) {
      held = holdDeclined(held, { code: `c${index}`, owner: "a" });
    }
    held = holdDeclined(held, { code: "c1", owner: "a" });
    const codes = Array.from({ length: MAX_OFFERS_PER_SENDER - 1 }, (_, index) => `c${index + 2}`);
    expect(held).toEqual(
      ["c0", ...codes, "c1"].map((code, index) => ({ code, owner: index === 0 ? "b" : "a" })),
    );
  });
});

describe("the Admin's declined list", () => {
  it("adds the friend last", () => {
    expect(holdDeclinedFriend(undefined, { identity: "a" })).toEqual(["a"]);
    expect(holdDeclinedFriend(["a"], { identity: "b" })).toEqual(["a", "b"]);
  });

  it("moves a friend declined again to the end", () => {
    expect(holdDeclinedFriend(["a", "b"], { identity: "a" })).toEqual(["b", "a"]);
  });

  it("past the cap the oldest goes", () => {
    const full = Array.from({ length: MAX_OWED_PER_ALBUM }, (_, i) => `k${i}`);
    const next = holdDeclinedFriend(full, { identity: "new" });
    expect(next).toEqual([...full.slice(1), "new"]);
  });

  it("clears one friend and is undefined when none are left", () => {
    expect(withoutDeclinedFriend(["a", "b"], { identity: "a" })).toEqual(["b"]);
    expect(withoutDeclinedFriend(["a"], { identity: "a" })).toBeUndefined();
    expect(withoutDeclinedFriend(undefined, { identity: "a" })).toBeUndefined();
    expect(withoutDeclinedFriend(["a"], { identity: "z" })).toEqual(["a"]);
  });
});

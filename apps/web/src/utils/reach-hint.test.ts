import { describe, it, expect } from "vite-plus/test";
import type { SyncStatus } from "@justus/core";
import {
  CONNECTING_FOR_MS,
  connectionGivenUp,
  GIVEN_UP_HOLDS_MS,
  givenUpHolds,
  unreachableMember,
} from "./reach-hint";

const status = (members: Array<Partial<SyncStatus["members"][number]>>): SyncStatus =>
  ({
    members: members.map((m, i) => ({
      key: `k${i}`,
      name: `M${i}`,
      admin: false,
      connected: false,
      ...m,
    })),
  }) as SyncStatus;

describe("unreachableMember", () => {
  it("is null when alone or when anyone else is connected", () => {
    expect(unreachableMember(null)).toBeNull();
    expect(unreachableMember(status([{ connected: true }]))).toBeNull();
    expect(unreachableMember(status([{ connected: true }, {}, { connected: true }]))).toBeNull();
  });

  it("names the Admin first when nobody else is connected", () => {
    const s = status([{ connected: true }, { name: "Alex" }, { name: "Maya", admin: true }]);
    expect(unreachableMember(s)).toBe("Maya");
  });

  it("falls back to the first member, or no name when it is unknown", () => {
    expect(unreachableMember(status([{ connected: true }, { name: "Alex" }]))).toBe("Alex");
    expect(unreachableMember(status([{ connected: true }, { name: "Unknown device" }]))).toBe("");
  });
});

describe("the waits", () => {
  function after(ms: number) {
    return { now: 1_000 + ms, unreached: { since: 1_000 } };
  }

  it("says nothing while somebody can be reached", () => {
    expect([connectionGivenUp({ now: 1e9 }), givenUpHolds({ now: 1e9 })]).toEqual([false, false]);
  });

  it("gives up connecting after 15 seconds", () => {
    expect(connectionGivenUp(after(CONNECTING_FOR_MS - 1))).toBe(false);
    expect(connectionGivenUp(after(CONNECTING_FOR_MS))).toBe(true);
  });

  it("holds the give-up for 30 seconds, so a return to the app keeps counting", () => {
    expect(givenUpHolds(after(GIVEN_UP_HOLDS_MS - 1))).toBe(false);
    expect(givenUpHolds(after(GIVEN_UP_HOLDS_MS))).toBe(true);
  });
});

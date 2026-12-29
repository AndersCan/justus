import { describe, it, expect } from "vite-plus/test";
import type { SyncStatus } from "@justus/core";
import {
  CONNECTING_FOR_MS,
  connectionGivenUp,
  REACH_HINT_AFTER_MS,
  reachHintOf,
  reachHintText,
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

describe("reachHintText", () => {
  it("suggests WiFi", () => {
    expect(reachHintText("Maya")).toBe(
      "Can't reach Maya. If you're both on mobile data, ask one of you to switch to WiFi.",
    );
    expect(reachHintText("")).toMatch(/^Can't reach anyone in this album yet\./);
  });
});

describe("the waits", () => {
  const after = (ms: number) => ({ now: 1_000 + ms, unreached: { name: "Maya", since: 1_000 } });

  it("says nothing while somebody can be reached", () => {
    expect([connectionGivenUp({ now: 1e9 }), reachHintOf({ now: 1e9 })]).toEqual([false, null]);
  });

  it("gives up connecting after 15 seconds and hints at WiFi after 30", () => {
    expect(connectionGivenUp(after(CONNECTING_FOR_MS - 1))).toBe(false);
    expect(connectionGivenUp(after(CONNECTING_FOR_MS))).toBe(true);
    expect(reachHintOf(after(REACH_HINT_AFTER_MS - 1))).toBeNull();
    expect(reachHintOf(after(REACH_HINT_AFTER_MS))).toMatch(/Can't reach Maya/);
  });
});

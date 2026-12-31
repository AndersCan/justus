import type { PeerLink } from "@justus/core";
import { describe, expect, it } from "vite-plus/test";
import { reachOf } from "./where-it-broke";

const ONLINE = { isOnline: true };
const OFFLINE = { isOnline: false };

describe("reachOf", () => {
  it("reads connected as done 4 with no trouble, also when offline", () => {
    const link: PeerLink = { state: "connected" };
    expect(reachOf(link, ONLINE)).toEqual({ done: 4, isTrying: false });
    expect(reachOf(link, OFFLINE)).toEqual({ done: 4, isTrying: false });
  });

  it("reads not online as done 0, offline, on your side, not trying", () => {
    const link: PeerLink = { state: "looking" };
    expect(reachOf(link, OFFLINE)).toEqual({
      done: 0,
      trouble: "offline",
      side: "yours",
      isTrying: false,
    });
  });

  it("reads looking as done 1 with no trouble, trying", () => {
    expect(reachOf({ state: "looking" }, ONLINE)).toEqual({ done: 1, isTrying: true });
  });

  it("reads trying without trouble as done 2 with no trouble, trying", () => {
    expect(reachOf({ state: "trying" }, ONLINE)).toEqual({ done: 2, isTrying: true });
  });

  it("reads trying with notFound as done 1 on their side, trying", () => {
    expect(reachOf({ state: "trying", trouble: "notFound" }, ONLINE)).toEqual({
      done: 1,
      trouble: "notFound",
      side: "theirs",
      isTrying: true,
    });
  });

  it("reads trying with noAnswer as done 2 on their side, trying", () => {
    expect(reachOf({ state: "trying", trouble: "noAnswer" }, ONLINE)).toEqual({
      done: 2,
      trouble: "noAnswer",
      side: "theirs",
      isTrying: true,
    });
  });

  it("reads trying with blocked as done 3 in between, trying", () => {
    expect(reachOf({ state: "trying", trouble: "blocked" }, ONLINE)).toEqual({
      done: 3,
      trouble: "blocked",
      side: "between",
      isTrying: true,
    });
  });

  it("reads trying with mustWait as done 3 in between, trying", () => {
    expect(reachOf({ state: "trying", trouble: "mustWait" }, ONLINE)).toEqual({
      done: 3,
      trouble: "mustWait",
      side: "between",
      isTrying: true,
    });
  });

  it("reads trying with unclear as done 2 with no side, trying", () => {
    const reach = reachOf({ state: "trying", trouble: "unclear" }, ONLINE);
    expect(reach).toEqual({ done: 2, trouble: "unclear", isTrying: true });
    expect(reach).not.toHaveProperty("side");
  });

  it("reads stuck with a trouble as that trouble, not trying", () => {
    expect(reachOf({ state: "stuck", trouble: "notFound" }, ONLINE)).toEqual({
      done: 1,
      trouble: "notFound",
      side: "theirs",
      isTrying: false,
    });
  });

  it("reads stuck without a trouble as unclear, not trying", () => {
    const reach = reachOf({ state: "stuck" }, ONLINE);
    expect(reach).toEqual({ done: 2, trouble: "unclear", isTrying: false });
    expect(reach).not.toHaveProperty("side");
  });
});

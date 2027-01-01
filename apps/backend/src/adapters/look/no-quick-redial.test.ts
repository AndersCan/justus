import { describe, expect, test } from "vite-plus/test";
import type { ConnectWhy } from "../../connect-why";
import { stopQuickRedial } from "./no-quick-redial";

function fakePeer(): { reconnect(isWanted: boolean): void; calls: boolean[] } {
  const calls: boolean[] = [];
  return {
    calls,
    reconnect(isWanted) {
      calls.push(isWanted);
    },
  };
}

describe("stopQuickRedial", () => {
  test("both-routers-changing on a known peer turns its redials off", () => {
    const known = fakePeer();
    const other = fakePeer();
    const peers = new Map([
      ["aa", known],
      ["bb", other],
    ]);
    stopQuickRedial({ peers }, { peerKey: "aa", why: "both-routers-changing" });
    expect({ known: known.calls, other: other.calls }).toEqual({ known: [false], other: [] });
  });

  test("both-routers-changing on an unknown peer does nothing", () => {
    const other = fakePeer();
    const peers = new Map([["bb", other]]);
    stopQuickRedial({ peers }, { peerKey: "aa", why: "both-routers-changing" });
    expect(other.calls).toEqual([]);
  });

  test("any other reason leaves the redials on", () => {
    const known = fakePeer();
    const peers = new Map([["aa", known]]);
    const others: ConnectWhy[] = [
      "no-answer",
      "must-wait",
      "no-direct-link",
      "stopped-early",
      "other",
    ];
    for (const why of others) {
      stopQuickRedial({ peers }, { peerKey: "aa", why });
    }
    expect(known.calls).toEqual([]);
  });
});

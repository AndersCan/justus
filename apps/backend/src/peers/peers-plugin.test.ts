import { describe, expect, test } from "vite-plus/test";
import type { PeersReport } from "@justus/core";
import { createPeersPlugin } from "./peers-plugin";

const REPORT: PeersReport = {
  now: 1,
  isOnline: true,
  known: ["0123456789ab"],
  answered: [{ node: "0123456789ab", at: 1 }],
  peers: [],
};

/** Asks the plugin for `peers.report` the way the runtime does. */
function invokeReport(plugin: ReturnType<typeof createPeersPlugin>) {
  const adapter = plugin.runtimes.bare;
  if (!adapter?.invoke) throw new Error("no invoke adapter");
  return adapter.invoke("peers.report", {}, { runtime: "bare", payload: new Uint8Array() });
}

describe("justus.peers plugin", () => {
  test("peers.report answers what the links report", async () => {
    const plugin = createPeersPlugin({ links: { report: () => Promise.resolve(REPORT) } });
    const [error, report] = await invokeReport(plugin);
    expect({ error: error ?? undefined, report }).toEqual({ error: undefined, report: REPORT });
  });

  test("a failed report is not swallowed: the rejection reaches the runtime", async () => {
    const plugin = createPeersPlugin({
      links: { report: () => Promise.reject(new Error("links are down")) },
    });
    await expect(invokeReport(plugin)).rejects.toThrow("links are down");
  });
});

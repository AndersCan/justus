import { type EventSpec, invokeEvent } from "@ekrooh/bare/core";
import type { PeersReport } from "./types";

const PEERS_TIMEOUT_MS = 5_000;

export const peerSpecs = {
  /** Reads where this phone stands with everyone, and looks again for who is not connected. Asked while the page is on screen. */
  report: {
    pluginId: "justus.peers",
    name: "peers.report",
    args: {},
    result: {} as PeersReport,
  },
} as const satisfies Record<string, EventSpec<Record<string, never>, unknown>>;

export const peerEvents = {
  report() {
    return invokeEvent(peerSpecs.report, {}, null, PEERS_TIMEOUT_MS);
  },
};

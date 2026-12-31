import type { Peer, PeerTraffic } from "@justus/core";

/** How many reports the speed is taken over: at one a second, a jump settles and a stop still shows soon. */
export const REPORTS_KEPT = 4;

/** Bytes per second in each direction. */
export type PeerSpeed = PeerTraffic;

/** What a speed is taken from: who carried how much at `now` (ms). */
export interface TrafficReport {
  now: number;
  peers: readonly Pick<Peer, "id" | "traffic">[];
}

/**
 * How fast each connected peer is now, by peer id, from the last reports, oldest first. Empty until two reports are in.
 * Bytes that were there when a peer first shows up are not counted, as they may be old.
 */
export function speedsOf(reports: readonly TrafficReport[]): ReadonlyMap<string, PeerSpeed> {
  const speeds = new Map<string, PeerSpeed>();
  if (reports.length < 2) return speeds;
  const first = reports[0];
  const last = reports[reports.length - 1];
  const seconds = (last.now - first.now) / 1000;
  if (seconds <= 0) return speeds;
  for (const peer of last.peers) {
    if (peer.traffic === undefined) continue;
    const total: PeerSpeed = { received: 0, sent: 0 };
    for (let index = 1; index < reports.length; index += 1) {
      const older = trafficOf({ report: reports[index - 1], id: peer.id });
      const newer = trafficOf({ report: reports[index], id: peer.id });
      const added = addedOf({ older, newer });
      total.received += added.received;
      total.sent += added.sent;
    }
    speeds.set(peer.id, { received: total.received / seconds, sent: total.sent / seconds });
  }
  return speeds;
}

interface TrafficOf {
  report: TrafficReport;
  id: string;
}

/** The traffic of one peer in one report, if it has any. */
function trafficOf(options: TrafficOf): PeerTraffic | undefined {
  return options.report.peers.find((peer) => peer.id === options.id)?.traffic;
}

interface AddedOptions {
  older: PeerTraffic | undefined;
  newer: PeerTraffic | undefined;
}

/** The bytes added between two reports; no traffic in the older one adds 0. */
function addedOf(options: AddedOptions): PeerSpeed {
  if (options.older === undefined || options.newer === undefined) return { received: 0, sent: 0 };
  return {
    received: addedOne({ older: options.older.received, newer: options.newer.received }),
    sent: addedOne({ older: options.older.sent, newer: options.newer.sent }),
  };
}

interface AddedOneOptions {
  older: number;
  newer: number;
}

/** A number that went down means a new connection, so the new number is all that is added. */
function addedOne(options: AddedOneOptions): number {
  if (options.newer < options.older) return options.newer;
  return options.newer - options.older;
}

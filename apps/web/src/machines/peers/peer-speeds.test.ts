import { expect, test } from "vite-plus/test";
import type { Peer, PeersReport, PeerTraffic } from "@justus/core";
import { speedsOf } from "./peer-speeds";

function peerWith(id: string, traffic?: PeerTraffic): Peer {
  const peer: Peer = { id, name: "", albums: [], link: { state: "connected" } };
  if (traffic !== undefined) peer.traffic = traffic;
  return peer;
}

interface ReportAtOptions {
  peers: Peer[];
}

function reportAt(now: number, options: ReportAtOptions): PeersReport {
  return { now, isOnline: true, known: [], answered: [], peers: options.peers };
}

test("fewer than two reports give no speeds", () => {
  expect(speedsOf([])).toEqual(new Map());
  const single = [reportAt(0, { peers: [peerWith("a", { received: 1, sent: 1 })] })];
  expect(speedsOf(single)).toEqual(new Map());
});

test("no time between the first and the last report gives no speeds", () => {
  const same = [
    reportAt(5_000, { peers: [peerWith("a", { received: 0, sent: 0 })] }),
    reportAt(5_000, { peers: [peerWith("a", { received: 10, sent: 10 })] }),
  ];
  expect(speedsOf(same)).toEqual(new Map());
});

test("only a peer with traffic in the newest report is in the result", () => {
  const reports = [
    reportAt(0, {
      peers: [peerWith("a", { received: 0, sent: 0 }), peerWith("b", { received: 0, sent: 0 })],
    }),
    reportAt(1_000, { peers: [peerWith("a", { received: 100, sent: 50 }), peerWith("b")] }),
  ];
  expect(speedsOf(reports)).toEqual(new Map([["a", { received: 100, sent: 50 }]]));
});

test("speed is the sum of the added bytes over the seconds between the first and the last report, not rounded", () => {
  const reports = [
    reportAt(0, { peers: [peerWith("a", { received: 0, sent: 0 })] }),
    reportAt(1_000, { peers: [peerWith("a", { received: 10, sent: 4 })] }),
    reportAt(3_000, { peers: [peerWith("a", { received: 20, sent: 5 })] }),
  ];
  expect(speedsOf(reports)).toEqual(new Map([["a", { received: 20 / 3, sent: 5 / 3 }]]));
});

test("a number that went down adds the new number", () => {
  const reports = [
    reportAt(0, { peers: [peerWith("a", { received: 900, sent: 900 })] }),
    reportAt(2_000, { peers: [peerWith("a", { received: 30, sent: 1_000 })] }),
  ];
  expect(speedsOf(reports)).toEqual(new Map([["a", { received: 15, sent: 50 }]]));
});

test("no traffic in the older report of a step adds 0", () => {
  const reports = [
    reportAt(0, { peers: [peerWith("a")] }),
    reportAt(1_000, { peers: [peerWith("a", { received: 70, sent: 30 })] }),
  ];
  expect(speedsOf(reports)).toEqual(new Map([["a", { received: 0, sent: 0 }]]));
});

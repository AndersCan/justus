import { expect, test } from "vite-plus/test";

import { sendingSpeed, type SentTo, trafficReport } from "./computers-watch-machine";

test("trafficReport is at the time given", () => {
  expect(trafficReport([], { now: 4_000 })).toEqual({ now: 4_000, peers: [] });
});

test("trafficReport gives each computer a peer with its identity as id", () => {
  const computers: SentTo[] = [{ identity: "a" }, { identity: "b" }];
  const report = trafficReport(computers, { now: 0 });
  expect(report.peers.map((peer) => peer.id)).toEqual(["a", "b"]);
});

test("trafficReport gives traffic with the bytes sent and 0 received when sentBytes is set", () => {
  const report = trafficReport([{ identity: "a", sentBytes: 700 }], { now: 0 });
  expect(report.peers).toEqual([{ id: "a", traffic: { received: 0, sent: 700 } }]);
});

test("trafficReport gives no traffic when sentBytes is unset", () => {
  const report = trafficReport([{ identity: "a" }], { now: 0 });
  expect("traffic" in report.peers[0]).toBe(false);
});

test("sendingSpeed is undefined until two answers name the computer with bytes", () => {
  expect(sendingSpeed({ reports: [] }, { identity: "a" })).toBeUndefined();
  const one = trafficReport([{ identity: "a", sentBytes: 0 }], { now: 0 });
  expect(sendingSpeed({ reports: [one] }, { identity: "a" })).toBeUndefined();
  const none = trafficReport([{ identity: "a" }], { now: 1_000 });
  expect(sendingSpeed({ reports: [one, none] }, { identity: "a" })).toBeUndefined();
});

test("sendingSpeed is the bytes sent a second over the reports", () => {
  const reports = [
    trafficReport([{ identity: "a", sentBytes: 0 }], { now: 0 }),
    trafficReport([{ identity: "a", sentBytes: 500 }], { now: 1_000 }),
  ];
  expect(sendingSpeed({ reports }, { identity: "a" })).toBe(500);
});

test("sendingSpeed is undefined for a computer the last answer does not name with bytes", () => {
  const reports = [
    trafficReport([{ identity: "a", sentBytes: 0 }], { now: 0 }),
    trafficReport([{ identity: "a", sentBytes: 500 }], { now: 1_000 }),
    trafficReport([{ identity: "a" }], { now: 2_000 }),
  ];
  expect(sendingSpeed({ reports }, { identity: "a" })).toBeUndefined();
});

test("sendingSpeed counts nothing as sent when one of two connections closes", () => {
  const both = trafficReport([{ identity: "a", sentBytes: 5_000 }], { now: 0 });
  const one = trafficReport([{ identity: "a", sentBytes: 4_000 }], { now: 1_000, before: both });
  const next = trafficReport([{ identity: "a", sentBytes: 4_100 }], { now: 2_000, before: one });
  const last = trafficReport([{ identity: "a", sentBytes: 4_300 }], { now: 3_000, before: next });
  const reports = [both, one, next, last];
  expect(sendingSpeed({ reports }, { identity: "a" })).toBeCloseTo(200 / 3);
});

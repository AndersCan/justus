import { afterEach, expect, it } from "vite-plus/test";
import crypto from "hypercore-crypto";
import createTestnet from "hyperdht/testnet";
import { createHyperPeerNetwork } from "../src/adapters/hyper-peer-network.ts";
import type { P2pEvent, P2pFields, P2pLog } from "../src/p2p-log.ts";
import type { PeerEvent } from "../src/ports/peer-network.ts";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
}, 20_000);

function phone(bootstrap: string[], events: P2pEvent[]) {
  const network = createHyperPeerNetwork({
    bootstrap,
    replicate: () => {},
    log: ((event, fields = {}) => void events.push({ event, fields })) as P2pLog,
  });
  const connected = new Promise<void>((resolve) =>
    network.start(
      "a".repeat(64),
      (e: PeerEvent) => {
        if (e.type === "connected") resolve();
      },
      1,
    ),
  );
  cleanups.push(() => network.close());
  return { network, connected };
}

it("logs the DHT state at join, each lookup's peers and each dial", async () => {
  const net = await createTestnet(5);
  cleanups.push(() => net.destroy());
  const aLog: P2pEvent[] = [];
  const bLog: P2pEvent[] = [];
  const a = phone(net.bootstrap, aLog);
  const b = phone(net.bootstrap, bLog);
  const topic = "b".repeat(64);
  a.network.join(topic, { server: true });
  b.network.join(topic, { server: false });
  b.network.findPeers(topic, () => false);
  await Promise.all([a.connected, b.connected]);

  const join = aLog.find((e) => e.event === "topic.join");
  expect(join?.fields).toMatchObject({ served: true, firewalled: expect.any(Boolean) });
  expect(join?.fields.table).toEqual(expect.any(Number));
  const all = [...aLog, ...bLog].map((e) => e.event);
  expect(all).toContain("connect.attempt");
  expect(bLog.some((e) => e.event === "lookup.peer")).toBe(true);
  expect(bLog.some((e) => e.event === "lookup.done" && Number(e.fields.peers) > 0)).toBe(true);
  // The rediscover loop looks again at 500 ms: the second lookup counts its own peers.
  await new Promise((r) => setTimeout(r, 1500));
  const lookups = bLog.filter((e) => e.event === "lookup.done" && e.fields.kind === "lookup");
  expect(lookups.length).toBeGreaterThan(1);
  expect(Number(lookups[1].fields.peers)).toBeGreaterThan(0);
  // Several nodes answer with the same phone: each answer counts, and the phone is named once per lookup.
  expect(Math.max(...lookups.map((e) => Number(e.fields.peers)))).toBeGreaterThan(1);
  const at = [-1, ...lookups.map((e) => bLog.indexOf(e))];
  for (let i = 1; i < at.length; i++) {
    const named = bLog.slice(at[i - 1] + 1, at[i]).filter((e) => e.event === "lookup.peer");
    expect(named).toHaveLength(Number(bLog[at[i]].fields.peers) > 0 ? 1 : 0);
  }
}, 20_000);

it("a served topic only announces, so no lookup.done says kind=lookup", async () => {
  const net = await createTestnet(5);
  cleanups.push(() => net.destroy());
  const events: P2pEvent[] = [];
  const network = createHyperPeerNetwork({
    bootstrap: net.bootstrap,
    replicate: () => {},
    log: ((event, fields = {}) => void events.push({ event, fields })) as P2pLog,
  });
  network.start("a".repeat(64), () => {}, 1);
  cleanups.push(() => network.close());
  const topic = "b".repeat(64);
  network.join(topic, { server: true });
  // No peer: the rediscover loop refreshes the topic at 500 ms, a second (non-first) announce.
  network.findPeers(topic, () => false);
  await new Promise((r) => setTimeout(r, 2500));
  const done = events.filter((e) => e.event === "lookup.done").map((e) => e.fields.kind);
  expect(done.filter((k) => k === "lookup")).toEqual([]);
}, 20_000);

it("a dial that opened and later dropped is not logged as a failed dial", async () => {
  const net = await createTestnet(5);
  cleanups.push(() => net.destroy());
  const logs: P2pEvent[][] = [[], []];
  const phones = logs.map((events) => {
    const network = createHyperPeerNetwork({
      bootstrap: net.bootstrap,
      replicate: () => {},
      log: ((event, fields = {}) => void events.push({ event, fields })) as P2pLog,
    });
    const connected = new Promise<void>((resolve) =>
      network.start("a".repeat(64), (e: PeerEvent) => e.type === "connected" && resolve(), 1),
    );
    cleanups.push(() => network.close());
    return { network, connected };
  });
  const topic = "b".repeat(64);
  phones[0].network.join(topic, { server: true });
  phones[1].network.join(topic, { server: false });
  phones[1].network.findPeers(topic, () => false);
  await Promise.all(phones.map((p) => p.connected));
  await phones[0].network.close();
  await new Promise((r) => setTimeout(r, 1000));
  const dialer = logs[1].map((e) => e.event);
  expect(dialer).toContain("conn.open");
  // p2p-log.ts: "connect.error peer ms err   a dial failed". This dial opened, so it neither failed nor closed.
  expect(dialer.filter((event) => event.startsWith("connect."))).toEqual([
    "connect.attempt",
    "connect.open",
  ]);
}, 20_000);

it("a lookup after an announce is still logged as a lookup", async () => {
  const net = await createTestnet(5);
  cleanups.push(() => net.destroy());
  const events: P2pEvent[] = [];
  function log(event: string, fields: P2pFields = {}) {
    events.push({ event, fields });
  }
  const network = createHyperPeerNetwork({ bootstrap: net.bootstrap, replicate: () => {}, log });
  network.start("a".repeat(64), () => {}, 1);
  cleanups.push(() => network.close());
  const served = "b".repeat(64);
  const looked = "c".repeat(64);
  network.join(served, { server: true });
  network.findPeers(served, () => false);
  network.join(looked, { server: false });
  network.findPeers(looked, () => false);
  await new Promise((r) => setTimeout(r, 2500));
  const kinds = new Set<string>();
  for (const entry of events) {
    if (entry.event === "lookup.done") kinds.add(`${entry.fields.kind} ${entry.fields.topic}`);
  }
  expect([...kinds].sort()).toEqual(["announce bbbbbbbb", "lookup cccccccc"]);
}, 20_000);

it("a served topic with only this phone on it never logs this phone as a peer", async () => {
  const net = await createTestnet(5);
  cleanups.push(() => net.destroy());
  const events: P2pEvent[] = [];
  const a = phone(net.bootstrap, events);
  const topic = "b".repeat(64);
  a.network.join(topic, { server: true });
  // The lookup finds this phone's own announcement; it must not be counted or named.
  a.network.findPeers(topic, () => false);
  await new Promise((r) => setTimeout(r, 3000));
  const done = events.filter((e) => e.event === "lookup.done");
  expect(done.length).toBeGreaterThan(1);
  expect(events.some((e) => e.event === "lookup.peer")).toBe(false);
  for (const e of done) expect(e.fields.peers).toBe(0);
}, 20_000);

it("a dial nobody answers says the other phone did not answer", async () => {
  const net = await createTestnet(5);
  cleanups.push(() => net.destroy());
  const topic = "b".repeat(64);
  // Announced, but no phone listens at that key: what a phone that lost its network leaves behind.
  await net.nodes[1].announce(Buffer.from(topic, "hex"), crypto.keyPair()).finished();
  const events: P2pEvent[] = [];
  const { network } = phone(net.bootstrap, events);
  network.join(topic, { server: false });
  await expect
    .poll(() => events.find((event) => event.event === "connect.error")?.fields, {
      timeout: 15_000,
    })
    .toMatchObject({ why: "no-answer", theirs: "unknown", mine: expect.any(String) });
}, 20_000);

it("a connected dial shares one trace from its lookup to its close", async () => {
  const net = await createTestnet(5);
  cleanups.push(() => net.destroy());
  const aLog: P2pEvent[] = [];
  const bLog: P2pEvent[] = [];
  const a = phone(net.bootstrap, aLog);
  const b = phone(net.bootstrap, bLog);
  const topic = "b".repeat(64);
  a.network.join(topic, { server: true });
  b.network.join(topic, { server: false });
  b.network.findPeers(topic, () => false);
  await Promise.all([a.connected, b.connected]);
  // Either phone may dial the other first: take the dial's trace from the line that says it opened.
  await expect.poll(() => bLog.some((e) => e.event === "connect.open")).toBe(true);
  const trace = bLog.find((e) => e.event === "connect.open")?.fields.trace;
  expect(trace).toMatch(/^[0-9a-f]{6}$/);
  const named = (events: P2pEvent[]) => events.filter((e) => e.fields.trace === trace);
  const names = () => named(bLog).map((e) => e.event);
  expect(names()).toEqual(
    expect.arrayContaining(["lookup.peer", "connect.attempt", "connect.open", "conn.open"]),
  );
  expect(names().indexOf("lookup.peer")).toBeLessThan(names().indexOf("connect.attempt"));
  await a.network.close();
  await expect.poll(() => names().includes("conn.close")).toBe(true);
  for (const e of named(bLog)) {
    if (
      ["lookup.peer", "connect.attempt", "connect.open", "conn.open", "conn.close"].includes(
        e.event,
      )
    ) {
      expect(e.fields.trace).toBe(trace);
    }
  }
}, 20_000);

it("a dial nobody answers: its attempt and error share a trace, and a later try has another", async () => {
  const net = await createTestnet(5);
  cleanups.push(() => net.destroy());
  const topic = "b".repeat(64);
  await net.nodes[1].announce(Buffer.from(topic, "hex"), crypto.keyPair()).finished();
  const events: P2pEvent[] = [];
  const { network } = phone(net.bootstrap, events);
  network.join(topic, { server: false });
  await expect
    .poll(() => events.find((event) => event.event === "connect.error")?.fields, {
      timeout: 15_000,
    })
    .toMatchObject({ trace: expect.stringMatching(/^[0-9a-f]{6}$/) });
  const attempts = () => events.filter((e) => e.event === "connect.attempt");
  const error = events.find((e) => e.event === "connect.error");
  expect(error?.fields.trace).toBe(attempts()[0].fields.trace);
  // A second try, if one starts within 15 s, takes a new trace.
  await expect.poll(() => attempts().length, { timeout: 15_000 }).toBeGreaterThan(1);
  expect(attempts()[1].fields.trace).not.toBe(attempts()[0].fields.trace);
}, 35_000);

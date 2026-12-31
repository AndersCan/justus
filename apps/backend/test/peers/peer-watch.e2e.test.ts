import { Duplex } from "node:stream";
import { afterEach, describe, expect, it } from "vite-plus/test";
import createTestnet from "hyperdht/testnet";
import { createHyperPeerNetwork } from "../../src/adapters/hyper-peer-network.ts";
import type { PeerEvent } from "../../src/ports/peer-network.ts";
import type { TrailStep } from "../../src/ports/peer-watch.ts";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
}, 20_000);

interface PhoneOptions {
  bootstrap: string[];
  identity: string;
}

interface WaitOptions {
  what: string;
}

interface Phone {
  network: ReturnType<typeof createHyperPeerNetwork>;
  steps: TrailStep[];
  streams: Duplex[];
  connected: Promise<void>;
}

interface KeepStreamOptions {
  streams: Duplex[];
}

/** Keeps each replicated connection open and reads what arrives on it. */
function keepStream(conn: unknown, options: KeepStreamOptions): void {
  if (!(conn instanceof Duplex)) return;
  conn.on("data", () => {});
  options.streams.push(conn);
}

/** A phone on the testnet: its network, every trail step it hears, and when it first connects. */
function phone(options: PhoneOptions): Phone {
  const streams: Duplex[] = [];
  const network = createHyperPeerNetwork({
    bootstrap: options.bootstrap,
    replicate: (conn) => keepStream(conn, { streams }),
  });
  const steps: TrailStep[] = [];
  network.onTrail((step: TrailStep) => steps.push(step));
  const connected = new Promise<void>((resolve) =>
    network.start(
      options.identity,
      (event: PeerEvent) => {
        if (event.type === "connected") resolve();
      },
      1,
    ),
  );
  cleanups.push(() => network.close());
  return { network, steps, streams, connected };
}

/** Polls every 50 ms for up to 15 s until `check` holds; throws naming `what` if it never does. */
async function until(check: () => boolean, options: WaitOptions): Promise<void> {
  const deadline = Date.now() + 15_000;
  while (!check()) {
    if (Date.now() >= deadline) throw new Error(`Timed out waiting for ${options.what}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** Starts a testnet and registers its shutdown. */
async function startTestnet() {
  const net = await createTestnet(5);
  cleanups.push(() => net.destroy());
  return net;
}

const HEX_KEY = /^[0-9a-f]{64}$/;
const SHORT_NAME = /^[0-9a-f]{12}$/;

describe("peer watch", () => {
  it("tells answered, found and dialing on the way to a connection, and counts the bytes", async () => {
    const net = await startTestnet();
    const server = phone({ bootstrap: net.bootstrap, identity: "a".repeat(64) });
    const client = phone({ bootstrap: net.bootstrap, identity: "b".repeat(64) });
    const topic = "c".repeat(64);
    server.network.join(topic, { server: true });
    client.network.join(topic, { server: false });
    client.network.findPeers(topic, () => client.network.connectionCount() > 0);
    await client.connected;

    const kinds = client.steps.map((step) => step.type);
    expect(kinds).toEqual(expect.arrayContaining(["answered", "found", "dialing"]));
    const found = client.steps.find((step) => step.type === "found");
    expect(found).toEqual({ type: "found", topic, peerKey: expect.stringMatching(HEX_KEY) });
    const dialing = client.steps.find((step) => step.type === "dialing");
    expect(dialing).toEqual({ type: "dialing", peerKey: expect.stringMatching(HEX_KEY) });

    const [first] = client.network.traffic();
    expect(first).toMatchObject({ peerKey: expect.stringMatching(HEX_KEY) });
    const before = first?.received ?? 0;
    const [sender] = server.streams;
    sender?.write(Buffer.alloc(4096, 1));
    await until(() => (client.network.traffic()[0]?.received ?? 0) > before, {
      what: "the bytes received to grow",
    });
    expect(client.network.traffic()[0]?.received ?? 0).toBeGreaterThan(before);
  }, 30_000);

  it("knows the computers on the network by 12-hex names", async () => {
    const net = await startTestnet();
    const server = phone({ bootstrap: net.bootstrap, identity: "a".repeat(64) });
    const client = phone({ bootstrap: net.bootstrap, identity: "b".repeat(64) });
    const topic = "d".repeat(64);
    server.network.join(topic, { server: true });
    client.network.join(topic, { server: false });
    client.network.findPeers(topic, () => client.network.connectionCount() > 0);
    await client.connected;

    const nodes = client.network.knownNodes();
    expect(nodes.length).toBeGreaterThan(0);
    for (const node of nodes) expect(node).toMatch(SHORT_NAME);
  }, 30_000);

  it("a topic nobody announces gives lookedUp with no phones", async () => {
    const net = await startTestnet();
    const client = phone({ bootstrap: net.bootstrap, identity: "b".repeat(64) });
    const topic = "e".repeat(64);
    client.network.join(topic, { server: false });
    client.network.findPeers(topic, () => false);

    await until(() => client.steps.some((step) => step.type === "lookedUp"), {
      what: "a lookedUp step",
    });
    expect(client.steps.find((step) => step.type === "lookedUp")).toEqual({
      type: "lookedUp",
      topic,
      phones: [],
    });
  }, 30_000);

  it("lookOnce finds a phone on a topic that was never joined, once per minute at most", async () => {
    const net = await startTestnet();
    const server = phone({ bootstrap: net.bootstrap, identity: "a".repeat(64) });
    const client = phone({ bootstrap: net.bootstrap, identity: "b".repeat(64) });
    const topic = "9".repeat(64);
    client.network.lookOnce(topic);
    client.network.lookOnce(topic);
    await until(() => client.steps.some((step) => step.type === "lookedUp"), {
      what: "the look to end",
    });
    const looks = client.steps.filter((step) => step.type === "lookedUp");
    expect(looks).toEqual([{ type: "lookedUp", topic, phones: [] }]);
    // The other phone opens the app: it looks as well, so nobody has to ask again.
    server.network.join(topic, { server: true });
    client.network.join(topic, { server: false });
    client.network.findPeers(topic, () => client.network.connectionCount() > 0);
    await client.connected;
  }, 30_000);

  it("a search cut short by the app going out of sight says nobody is missing", async () => {
    const net = await startTestnet();
    const client = phone({ bootstrap: net.bootstrap, identity: "b".repeat(64) });
    const paused = new Promise<void>((resolve) => {
      client.network.onTrail((step: TrailStep) => {
        client.steps.push(step);
        // On the very first answer: the search has more computers to ask.
        const answers = client.steps.filter(({ type }) => type === "answered");
        if (step.type === "answered" && answers.length === 1) resolve(client.network.pause());
      });
    });
    client.network.lookOnce("8".repeat(64));
    await paused;
    expect(client.steps.filter((step) => step.type === "lookedUp")).toEqual([]);
  }, 30_000);

  it("leaving a topic ends its open look, so the next look searches again", async () => {
    const net = await startTestnet();
    const client = phone({ bootstrap: net.bootstrap, identity: "b".repeat(64) });
    const topic = "9".repeat(64);
    function searches(): number {
      return client.steps.filter((step) => step.type === "lookedUp").length;
    }
    client.network.lookOnce(topic);
    await until(() => searches() === 1, { what: "the first search" });
    client.network.leave(topic);
    client.network.lookOnce(topic);
    await until(() => searches() === 2, { what: "the second search" });
    expect(searches()).toBe(2);
  }, 60_000);

  it("dialing a phone that is gone gives dialFailed", async () => {
    const net = await startTestnet();
    const server = phone({ bootstrap: net.bootstrap, identity: "a".repeat(64) });
    const client = phone({ bootstrap: net.bootstrap, identity: "b".repeat(64) });
    const topic = "f".repeat(64);
    server.network.join(topic, { server: true });
    client.network.join(topic, { server: false });
    client.network.findPeers(topic, () => client.network.connectionCount() > 0);
    await client.connected;

    await server.network.close();
    await until(() => client.steps.some((step) => step.type === "dialFailed"), {
      what: "a dialFailed step",
    });
    expect(client.steps.find((step) => step.type === "dialFailed")).toEqual({
      type: "dialFailed",
      peerKey: expect.stringMatching(HEX_KEY),
      why: expect.any(String),
    });
  }, 60_000);
});

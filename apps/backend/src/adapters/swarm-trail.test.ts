import { EventEmitter } from "node:events";
import { describe, expect, test } from "vite-plus/test";
import { createConnectTraces } from "../connect-trace.ts";
import type { TrailStep } from "../ports/peer-watch.ts";
import { knownNodes, watchSwarm } from "./swarm-trail.ts";

function noLog() {}
const traces = createConnectTraces({ log: noLog, newTrace: () => "trace" });

interface FakeDialOptions {
  holepunch?: (
    remoteFirewall: number,
    localFirewall: number,
    remoteAddresses: unknown,
    localAddresses: unknown,
  ) => unknown;
}

/** The arguments watchSwarm passes to `dht.connect`: the key, then the dial's options. */
type DialArgs = [key: Uint8Array, dialOpts: FakeDialOptions | undefined];

interface FakeReply {
  from?: { id?: Uint8Array };
  peers?: { publicKey: Uint8Array }[];
}

class FakeQuery extends EventEmitter {
  closestNodes: unknown[] = [];
  map?: (reply: FakeReply) => FakeReply;
}

interface FakeSwarmOptions {
  nodes?: Uint8Array[];
  /** False: the queries the DHT makes have no `map` to read the replies with. */
  withMap?: boolean;
}

function bytesOf(fill: number): Uint8Array {
  return new Uint8Array(32).fill(fill);
}

function hexOf(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("hex");
}

function codedError(code: string): Error {
  return Object.assign(new Error(`failed with ${code}`), { code });
}

interface ReplyOptions {
  id: Uint8Array;
  /** The phones the answer names. */
  phones?: Uint8Array[];
}

function replyTo(query: FakeQuery, options: ReplyOptions): unknown {
  if (!query.map) throw new Error("query has no map");
  const { id, phones = [] } = options;
  return query.map({ from: { id }, peers: phones.map((publicKey) => ({ publicKey })) });
}

const NODE_NAME = /^[0-9a-f]{12}$/;

/** A DHT and swarm by hand: the dial, query and peer hooks that watchSwarm wraps, and nothing else. */
function fakeSwarm(options: FakeSwarmOptions = {}) {
  const { nodes = [], withMap = true } = options;
  const conns: EventEmitter[] = [];
  const dialOptions: FakeDialOptions[] = [];
  const queries: FakeQuery[] = [];
  function newQuery(): FakeQuery {
    const query = new FakeQuery();
    if (withMap) query.map = (reply) => reply;
    queries.push(query);
    return query;
  }
  const dht = {
    table: { toArray: () => nodes.map((id) => ({ id })) },
    connect(...args: DialArgs) {
      const conn = new EventEmitter();
      // The socket's own error listener: watchSwarm's comes and goes around it.
      conn.on("error", () => {});
      conns.push(conn);
      dialOptions.push(args[1] ?? {});
      return conn;
    },
    lookup(_topic: Uint8Array) {
      return newQuery();
    },
    announce(_topic: Uint8Array) {
      // The DHT announces by looking up inside the announce: that inner search is not a search of its own.
      this.lookup(_topic);
      return newQuery();
    },
  };
  const swarm = Object.assign(new EventEmitter(), {
    dht,
    keyPair: { publicKey: bytesOf(0x01) },
    _handlePeer(peer: { publicKey: Uint8Array }, _topic: Uint8Array) {
      return peer.publicKey.length;
    },
  });
  return { swarm, dht, conns, dialOptions, queries };
}

function watched(options: FakeSwarmOptions = {}) {
  const fake = fakeSwarm(options);
  const steps: TrailStep[] = [];
  watchSwarm(fake.swarm, {
    log: noLog,
    traces,
    tell: (step) => {
      steps.push(step);
    },
  });
  return { ...fake, steps };
}

describe("watchSwarm dials", () => {
  test("a dial says dialing, then dialFailed with why when it errors before it opens", () => {
    const { swarm, conns, steps } = watched();
    const peer = bytesOf(0xaa);
    swarm.dht.connect(peer, undefined);
    conns[0].emit("error", codedError("PEER_NOT_FOUND"));
    expect(steps).toEqual([
      { type: "dialing", peerKey: hexOf(peer) },
      { type: "dialFailed", peerKey: hexOf(peer), why: "no-answer" },
    ]);
  });

  test("the router types the hole-punch hook saw reach why", () => {
    const { swarm, conns, dialOptions, steps } = watched();
    const peer = bytesOf(0xbb);
    swarm.dht.connect(peer, undefined);
    dialOptions[0].holepunch?.(2, 2, undefined, undefined);
    conns[0].emit("error", codedError("HOLEPUNCH_ABORTED"));
    expect(steps.at(-1)).toEqual({
      type: "dialFailed",
      peerKey: hexOf(peer),
      why: "no-direct-link",
    });
  });

  test("the caller's own hole-punch hook still runs and its answer is kept", () => {
    const { swarm, dialOptions } = watched();
    swarm.dht.connect(bytesOf(0xcc), { holepunch: () => "caller" });
    expect(dialOptions[0].holepunch?.(1, 1, undefined, undefined)).toBe("caller");
  });

  test("a dial closed without an error is dropped, not failed", () => {
    const { swarm, conns, steps } = watched();
    const peer = bytesOf(0xde);
    swarm.dht.connect(peer, undefined);
    conns[0].emit("close");
    expect(steps).toEqual([
      { type: "dialing", peerKey: hexOf(peer) },
      { type: "dialDropped", peerKey: hexOf(peer) },
    ]);
  });

  test("no dialFailed once the dial opened, even when it later errors or closes", () => {
    const { swarm, conns, steps } = watched();
    const peer = bytesOf(0xdd);
    swarm.dht.connect(peer, undefined);
    conns[0].emit("open");
    conns[0].emit("error", codedError("PEER_CONNECTION_FAILED"));
    conns[0].emit("close");
    expect(steps.map((step) => step.type)).toEqual(["dialing"]);
  });
});

describe("watchSwarm searches", () => {
  test("found is said once per search, and again by the next search", () => {
    const { swarm, dht, steps } = watched();
    const topic = bytesOf(0x11);
    const peer = bytesOf(0x22);
    dht.lookup(topic);
    expect(swarm._handlePeer({ publicKey: peer }, topic)).toBe(32);
    swarm._handlePeer({ publicKey: peer }, topic);
    dht.lookup(topic);
    swarm._handlePeer({ publicKey: peer }, topic);
    expect(steps.filter((step) => step.type === "found")).toEqual([
      { type: "found", topic: hexOf(topic), peerKey: hexOf(peer) },
      { type: "found", topic: hexOf(topic), peerKey: hexOf(peer) },
    ]);
  });

  test("lookedUp has each phone the answers named once, and not this phone", () => {
    const { dht, queries, steps, swarm } = watched();
    const topic = bytesOf(0x33);
    dht.lookup(topic);
    const own = swarm.keyPair.publicKey;
    replyTo(queries[0], { id: bytesOf(0x44), phones: [bytesOf(0x55), own] });
    replyTo(queries[0], { id: bytesOf(0x45), phones: [bytesOf(0x55), bytesOf(0x66)] });
    queries[0].emit("end");
    queries[0].emit("close");
    expect(steps.filter((step) => step.type === "lookedUp")).toEqual([
      {
        type: "lookedUp",
        topic: hexOf(topic),
        phones: [hexOf(bytesOf(0x55)), hexOf(bytesOf(0x66))],
      },
    ]);
  });

  test("two searches of one topic at a time each keep what they were told", () => {
    const { dht, queries, steps } = watched();
    const topic = bytesOf(0x39);
    dht.lookup(topic);
    replyTo(queries[0], { id: bytesOf(0x44), phones: [bytesOf(0x55)] });
    dht.lookup(topic);
    queries[0].emit("end");
    queries[0].emit("close");
    expect(steps.filter((step) => step.type === "lookedUp")).toEqual([
      { type: "lookedUp", topic: hexOf(topic), phones: [hexOf(bytesOf(0x55))] },
    ]);
  });

  test("a search nobody answered, or cut short, says nothing of who is there", () => {
    const { dht, queries, steps } = watched();
    dht.lookup(bytesOf(0x34));
    queries[0].emit("end");
    queries[0].emit("close");
    dht.lookup(bytesOf(0x34));
    replyTo(queries[1], { id: bytesOf(0x44) });
    // The app goes out of sight: the search is closed before its end.
    queries[1].emit("close");
    expect(steps.filter((step) => step.type === "lookedUp")).toEqual([]);
  });

  test("answered is said once per reply, and the map's result is unchanged", () => {
    const { dht, queries, steps } = watched();
    dht.lookup(bytesOf(0x36));
    const first = replyTo(queries[0], { id: bytesOf(0x46) });
    replyTo(queries[0], { id: bytesOf(0x47) });
    expect(first).toEqual({ from: { id: bytesOf(0x46) }, peers: [] });
    expect(steps).toEqual([
      { type: "answered", node: expect.stringMatching(NODE_NAME) },
      { type: "answered", node: expect.stringMatching(NODE_NAME) },
    ]);
  });

  test("a search whose query has no map still runs and is not said to be answered", () => {
    const { swarm, dht, queries, steps } = watched({ withMap: false });
    const topic = bytesOf(0x37);
    expect(() => dht.lookup(topic)).not.toThrow();
    swarm._handlePeer({ publicKey: bytesOf(0x58) }, topic);
    queries[0].emit("end");
    queries[0].emit("close");
    expect(steps.map((step) => step.type)).toEqual(["found"]);
  });

  test("an announce is one search, not two: its inner lookup is not counted", () => {
    const { dht, queries, steps } = watched();
    const topic = bytesOf(0x38);
    dht.announce(topic);
    replyTo(queries[queries.length - 1], { id: bytesOf(0x48) });
    queries[queries.length - 1].emit("end");
    queries[queries.length - 1].emit("close");
    expect(steps.filter((step) => step.type === "lookedUp")).toEqual([
      { type: "lookedUp", topic: hexOf(topic), phones: [] },
    ]);
  });
});

describe("knownNodes", () => {
  test("names the computers in the routing table, and is empty for none", () => {
    const { swarm } = fakeSwarm({ nodes: [bytesOf(0x77), bytesOf(0x88)] });
    const names = knownNodes(swarm);
    // The same name each time, and not a part of the id, which would lead back to an address.
    expect(knownNodes(swarm)).toEqual(names);
    expect(names).toEqual([expect.stringMatching(NODE_NAME), expect.stringMatching(NODE_NAME)]);
    expect(names.filter((name) => /^(7+|8+)$/.test(name))).toEqual([]);
    expect(knownNodes(fakeSwarm().swarm)).toEqual([]);
  });
});

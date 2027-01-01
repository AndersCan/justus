import { EventEmitter } from "node:events";
import { afterEach, expect, it } from "vite-plus/test";
// @ts-expect-error: no types
import HyperDHT from "hyperdht";
import createTestnet from "hyperdht/testnet";
import Hyperswarm from "hyperswarm";
import type { P2pFields } from "../../p2p-log";
import { createHyperPeerNetwork } from "../hyper-peer-network";

const TOPIC = "f".repeat(64);

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  // The network closes before the nodes it runs on.
  await cleanups
    .splice(0)
    .reduceRight((closed, cleanup) => closed.then(cleanup), Promise.resolve());
});

interface Line {
  event: string;
  fields?: P2pFields;
}

interface SwapOptions {
  name: string;
  /** Gets the original method, returns the one to use. */
  replace: (original: any) => unknown;
}

/** Swaps one method of an untyped library class until the test ends. */
function swap(owner: any, options: SwapOptions) {
  const original = owner[options.name];
  owner[options.name] = options.replace(original);
  cleanups.push(() => {
    owner[options.name] = original;
  });
}

/** A phone in an album where nobody is, with its log and the Hyperswarm inside it. */
async function phoneAlone() {
  const net = await createTestnet(3);
  cleanups.push(() => net.destroy());
  let swarm: any;
  swap(Hyperswarm.prototype, {
    name: "join",
    replace: (join) =>
      function (this: unknown, ...rest: unknown[]) {
        swarm = this;
        return join.apply(this, rest);
      },
  });
  const lines: Line[] = [];
  const bootstrap: any = net.bootstrap;
  const network = createHyperPeerNetwork({
    bootstrap,
    replicate: () => {},
    log: (event, fields) => void lines.push({ event, fields }),
  });
  cleanups.push(() => network.close());
  network.start("a".repeat(64), () => {});
  network.join(TOPIC, { server: true });
  network.findPeers(TOPIC, () => network.connectionCount() > 0);
  function restarts() {
    const found = lines.filter((line) => line.event === "rediscover.restart");
    return found.map((line) => line.fields);
  }
  function gaveUp() {
    return lines.some((line) => line.event === "rediscover.giveup");
  }
  return { network, swarm, bootstrap, restarts, gaveUp };
}

/** A peer as a lookup finds it. */
function foundPeer() {
  const publicKey: Uint8Array = HyperDHT.keyPair().publicKey;
  return { publicKey, relayAddresses: [] };
}

/** Every dial ends with the error its peer has here, as hyperdht's do: "error", then "close". Returns the keys dialled. */
function failDials(codes: ReadonlyMap<Uint8Array, string>) {
  const dialled: Uint8Array[] = [];
  function dial(remotePublicKey: Uint8Array) {
    dialled.push(remotePublicKey);
    const conn = Object.assign(new EventEmitter(), {
      remotePublicKey,
      sendKeepAlive() {},
      destroy() {},
    });
    const code = codes.get(remotePublicKey);
    setTimeout(() => {
      conn.emit("error", Object.assign(new Error(code), { code }));
      conn.emit("close");
    }, 10);
    return conn;
  }
  swap(HyperDHT.prototype, { name: "connect", replace: () => dial });
  return (peer: { publicKey: Uint8Array }) =>
    dialled.filter((key) => Buffer.compare(key, peer.publicKey) === 0).length;
}

interface UntilOptions {
  /** Gives up after this many milliseconds. */
  ms: number;
}

/** Resolves once `check` is true, polling every 100 ms, or rejects after `options.ms`. */
async function until(check: () => boolean, options: UntilOptions) {
  const end = Date.now() + options.ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/** Hyperswarm's first quick redial of a peer it never reached comes after 5 to 6.5 s. */
const QUICK_REDIAL_MS = 9_000;

it("a change of network starts the search over, but not while the app is paused", async () => {
  const { network, swarm, restarts } = await phoneAlone();
  swarm.dht.emit("network-change");
  expect(restarts()).toEqual([{ reason: "changed", topics: 1 }]);
  await network.pause();
  swarm.dht.emit("network-change");
  expect(restarts()).toHaveLength(1);
  void network.resume();
  await network.pause();
  swarm.dht.emit("network-change");
  expect(restarts()).toHaveLength(1);
}, 30_000);

it("a network that answers again starts the search over", async () => {
  const { swarm, restarts } = await phoneAlone();
  swarm.dht.online = false;
  swarm.dht.emit("network-update");
  expect(restarts()).toEqual([]);
  swarm.dht.online = true;
  swarm.dht.emit("network-update");
  expect(restarts()).toEqual([{ reason: "back", topics: 1 }]);
}, 30_000);

it("a peer no dial from here can reach is dialled once per lookup, any other failed one again soon", async () => {
  const hopeless = foundPeer();
  const unlucky = foundPeer();
  const dialsOf = failDials(
    new Map([
      [hopeless.publicKey, "HOLEPUNCH_DOUBLE_RANDOMIZED_NATS"],
      [unlucky.publicKey, "PEER_CONNECTION_FAILED"],
    ]),
  );
  const { swarm } = await phoneAlone();
  const topic = Buffer.from(TOPIC, "hex");
  swarm._handlePeer(hopeless, topic);
  swarm._handlePeer(unlucky, topic);
  await new Promise((resolve) => setTimeout(resolve, QUICK_REDIAL_MS));
  expect(dialsOf(hopeless)).toBe(1);
  expect(dialsOf(unlucky)).toBeGreaterThan(1);
  swarm._handlePeer(hopeless, topic);
  expect(dialsOf(hopeless)).toBe(2);
}, 30_000);

it("an incoming connection from a peer whose dial failed as both-routers-changing is taken, after the search gave up", async () => {
  const peer = HyperDHT.keyPair();
  const realConnect = HyperDHT.prototype.connect;
  const dialsOf = failDials(new Map([[peer.publicKey, "HOLEPUNCH_DOUBLE_RANDOMIZED_NATS"]]));
  const { network, swarm, bootstrap, gaveUp } = await phoneAlone();
  // Offline, the search gives up after about 90 s; online it takes about 120 s.
  swarm.dht.online = false;
  swarm._handlePeer({ publicKey: peer.publicKey, relayAddresses: [] }, Buffer.from(TOPIC, "hex"));
  await until(() => dialsOf({ publicKey: peer.publicKey }) === 1, { ms: 5_000 });
  // Let the failed dial finish, then put the real dial back for the peer's own dial to us.
  await new Promise((resolve) => setTimeout(resolve, 100));
  HyperDHT.prototype.connect = realConnect;
  await until(gaveUp, { ms: 110_000 });
  swarm.dht.online = true;
  expect(network.connectionCount()).toBe(0);
  const theirs = new Hyperswarm({ keyPair: peer, bootstrap });
  cleanups.push(() => theirs.destroy());
  theirs.join(Buffer.from(TOPIC, "hex"), { client: true, server: false });
  await until(() => network.connectionCount() > 0, { ms: 30_000 });
  expect(network.connectionCount()).toBe(1);
}, 200_000);

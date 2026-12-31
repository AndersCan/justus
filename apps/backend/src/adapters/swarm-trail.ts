import crypto from "hypercore-crypto";
import { errText, type P2pLog, short } from "../p2p-log";
import type { ConnectTraces } from "../connect-trace";
import {
  mustWait,
  type MustWaitInput,
  ownRouter,
  type OwnRouterInput,
  routerKind,
  type RouterKind,
  whyFailed,
} from "../connect-why";
import type { TrailStep } from "../ports/peer-watch";

function toHex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("hex");
}

/** What the hole-punch hook saw for one dial: the router types, and whether the DHT was still spacing its punches. */
interface DialRouters {
  reached: boolean;
  mine: RouterKind;
  theirs: RouterKind;
  wait: boolean;
}

/** The hole-punch hook hyperdht calls with both firewall types and the addresses. */
type HolepunchHook = (
  remoteFirewall: number,
  localFirewall: number,
  remoteAddresses: unknown,
  localAddresses: unknown,
) => unknown;

interface DialOptions {
  holepunch?: HolepunchHook;
  [option: string]: unknown;
}

interface NoteRoutersOptions {
  dialOptions: DialOptions | undefined;
}

/** A Hyperswarm peer, as the trail reads it. */
interface PeerLike {
  publicKey: Uint8Array;
}

/** A DHT lookup or announce, as the trail reads it. */
interface QueryLike extends MappedQuery {
  on(event: string, listener: (...args: unknown[]) => void): unknown;
  closestNodes?: unknown[];
}

/** A dial, as the trail listens to it. */
interface ConnLike {
  on(event: string, listener: (...args: unknown[]) => void): unknown;
  once(event: string, listener: (...args: unknown[]) => void): unknown;
  off(event: string, listener: (...args: unknown[]) => void): unknown;
}

/** The DHT of a Hyperswarm instance, as the trail reads and wraps it. */
interface DhtLike extends OwnRouterInput, MustWaitInput {
  table?: { size?: number; toArray?: () => { id: Uint8Array }[] };
  bootstrapped?: boolean;
  lookup(topic: Uint8Array, ...rest: unknown[]): QueryLike;
  announce(topic: Uint8Array, ...rest: unknown[]): QueryLike;
  connect(key: Uint8Array, dialOptions: DialOptions | undefined, ...rest: unknown[]): ConnLike;
}

/** A Hyperswarm instance, as the trail reads and wraps it. */
interface SwarmLike {
  dht: DhtLike;
  connections?: { size: number };
  keyPair?: { publicKey?: Uint8Array };
  _handlePeer?: (peer: PeerLike, topic: Uint8Array) => unknown;
  on(event: "ban", listener: (info: PeerLike, thrown: unknown) => void): unknown;
}

/** Adds a hole-punch hook to a dial's options that only notes the router types; the caller's own hook still runs. */
function noteRouters(
  dht: MustWaitInput & OwnRouterInput,
  options: NoteRoutersOptions,
): { opts: DialOptions; routers: DialRouters } {
  const routers: DialRouters = { reached: false, mine: "unknown", theirs: "unknown", wait: false };
  const callerHook = options.dialOptions?.holepunch;
  // Hyperswarm's hook gets four positional arguments; this only notes them and never throws.
  function holepunch(
    remoteFirewall: number,
    localFirewall: number,
    remoteAddresses: unknown,
    localAddresses: unknown,
  ) {
    try {
      routers.reached = true;
      routers.theirs = routerKind(remoteFirewall);
      routers.mine = routerKind(localFirewall);
      routers.wait = mustWait(dht, { now: Date.now() });
    } catch {
      // Noting the routers must never break the dial.
    }
    return callerHook
      ? callerHook(remoteFirewall, localFirewall, remoteAddresses, localAddresses)
      : true;
  }
  return { opts: { ...options.dialOptions, holepunch }, routers };
}

/** The code of a dial's error, which names why it failed; its message can hold addresses. */
function codeOf(thrown: unknown): string | undefined {
  return thrown instanceof Error && "code" in thrown && typeof thrown.code === "string"
    ? thrown.code
    : undefined;
}

/** New at each start. An id is a plain hash of an address, so on its own it could be turned back into one. */
const nameSalt = crypto.randomBytes(32);

/** A name for a computer on the network that says nothing of its address: enough to tell it from the others. */
function nodeName(id: Uint8Array): string {
  return toHex(crypto.hash([nameSalt, id])).slice(0, 12);
}

/** One computer's answer to a query. */
interface NodeReply {
  from?: { id?: Uint8Array };
}

/** What the query makes of an answer: the phones that computer names, if it names any. */
interface NamedPhones {
  peers?: { publicKey: Uint8Array }[];
}

interface MappedQuery {
  map?: (reply: NodeReply) => NamedPhones | undefined;
}

interface OnAnswerOptions {
  heard(node: string): void;
  /** The key of each phone the answer names, own phone included. */
  named(peerKey: string): void;
}

/** Calls `heard` for each computer that answers the query, and `named` for the phones it names. The query reads its own `map` once per answer. */
function onAnswer(query: MappedQuery, options: OnAnswerOptions): void {
  const { map } = query;
  if (map === undefined) return;
  query.map = (reply) => {
    const id = reply.from?.id;
    if (id) options.heard(nodeName(id));
    const mapped = map(reply);
    for (const { publicKey } of mapped?.peers ?? []) options.named(toHex(publicKey));
    return mapped;
  };
}

/** The computers on the network this phone knows now. */
export function knownNodes(swarm: SwarmLike): string[] {
  const nodes: { id: Uint8Array }[] = swarm.dht.table?.toArray?.() ?? [];
  return nodes.map(({ id }) => nodeName(id));
}

interface KeyedSwarm {
  keyPair?: { publicKey?: Uint8Array };
}

function ownKeyOf(swarm: KeyedSwarm): string {
  const key = swarm.keyPair?.publicKey;
  return key ? toHex(key) : "";
}

interface WatchSwarmOptions {
  log: P2pLog;
  traces: ConnectTraces;
  /** Hears each step on the way to a peer, for the person who waits for it. */
  tell(step: TrailStep): void;
}

/**
 * Follows what the swarm does on the way to a connection: for the log (#2058), and for the Peers page. It adds hooks
 * that only listen; Hyperswarm's behaviour is unchanged.
 */
export function watchSwarm(swarm: SwarmLike, options: WatchSwarmOptions): void {
  const { log, traces, tell } = options;
  const dht = swarm.dht;
  const peersSeen = new Map<string, number>();
  /** The peers named in the log since a topic's lookup began: many nodes answer with the same one. */
  const peersLogged = new Map<string, Set<string>>();
  const connect = dht.connect.bind(dht);
  dht.connect = (key: Uint8Array, dialOptions: DialOptions | undefined, ...rest: unknown[]) => {
    const noted = noteRouters(dht, { dialOptions });
    const conn = connect(key, noted.opts, ...rest);
    const peer = short(key);
    const peerKey = toHex(key);
    const work = traces.dialStarted(peerKey);
    const startedAt = Date.now();
    let err: unknown;
    work.log("connect.attempt", { peer });
    tell({ type: "dialing", peerKey });
    function onError(thrown: unknown) {
      err = thrown;
      const { reached, mine: hookMine, theirs, wait } = noted.routers;
      // Without the hook there is no word from the other side: this phone's own router is all we know.
      const mine = reached ? hookMine : ownRouter(dht);
      const theirsKnown = reached ? theirs : "unknown";
      const why = whyFailed({ code: codeOf(thrown), reached, mine, theirs: theirsKnown, wait });
      work.log("connect.error", {
        peer,
        ms: Date.now() - startedAt,
        why,
        mine,
        theirs: theirsKnown,
        err: errText(thrown),
      });
      traces.endTry(peerKey, work);
      tell({ type: "dialFailed", peerKey, why });
    }
    function onClose() {
      if (err) return;
      work.log("connect.close", { peer, ms: Date.now() - startedAt });
      traces.endTry(peerKey, work);
      tell({ type: "dialDropped", peerKey });
    }
    conn.on("error", onError);
    conn.on("close", onClose);
    // Once open the dial is over: a later drop is `conn.close`, not a failed dial.
    conn.once("open", () => {
      work.log("connect.open", { peer, ms: Date.now() - startedAt });
      conn.off("error", onError);
      conn.off("close", onClose);
    });
    return conn;
  };
  /** `dht.announce` runs `dht.lookup` inside it: that inner call is the announce, not a lookup. */
  let announcing = false;
  function watchQuery(name: "lookup" | "announce") {
    const original = dht[name].bind(dht);
    dht[name] = (topic: Uint8Array, ...rest: unknown[]) => {
      if (name === "lookup" && announcing) return original(topic, ...rest);
      if (name === "announce") announcing = true;
      let query: QueryLike;
      try {
        query = original(topic, ...rest);
      } finally {
        if (name === "announce") announcing = false;
      }
      const hex = Buffer.from(topic).toString("hex");
      const startedAt = Date.now();
      let answers = 0;
      const phones = new Set<string>();
      onAnswer(query, {
        heard(node) {
          answers += 1;
          tell({ type: "answered", node });
        },
        named: (peerKey) => phones.add(peerKey),
      });
      peersSeen.set(hex, 0);
      peersLogged.set(hex, new Set());
      query.on("error", (thrown: unknown) =>
        log("lookup.error", { kind: name, topic: short(topic), err: errText(thrown) }),
      );
      let isComplete = false;
      query.on("end", () => {
        isComplete = true;
      });
      query.on("close", () => {
        const peers = peersSeen.get(hex) ?? 0;
        log("lookup.done", {
          kind: name,
          topic: short(topic),
          peers,
          closest: query.closestNodes?.length,
          ms: Date.now() - startedAt,
        });
        // Cut short, or without a single answer: then nobody was really looked for.
        if (!isComplete || answers === 0) return;
        phones.delete(ownKeyOf(swarm));
        tell({ type: "lookedUp", topic: hex, phones: [...phones] });
      });
      return query;
    };
  }
  watchQuery("lookup");
  watchQuery("announce");
  const handlePeer = swarm._handlePeer?.bind(swarm);
  if (handlePeer) {
    swarm._handlePeer = (peer: PeerLike, topic: Uint8Array) => {
      const key = toHex(peer.publicKey);
      if (key !== ownKeyOf(swarm)) {
        const hex = toHex(topic);
        peersSeen.set(hex, (peersSeen.get(hex) ?? 0) + 1);
        const logged = peersLogged.get(hex) ?? new Set();
        peersLogged.set(hex, logged);
        if (!logged.has(key)) {
          traces.ofPeer(key).log("lookup.peer", { topic: short(topic), peer: short(key) });
          tell({ type: "found", topic: hex, peerKey: key });
        }
        logged.add(key);
      }
      return handlePeer(peer, topic);
    };
  }
  swarm.on("ban", (info: PeerLike, thrown: unknown) => {
    const key = toHex(info.publicKey);
    const work = traces.ofPeer(key);
    work.log("connect.ban", { peer: short(key), err: errText(thrown) });
    traces.endTry(key, work);
  });
}

/** The network as this phone sees it, for the log. */
export function dhtState(swarm: SwarmLike) {
  return {
    table: swarm.dht.table?.size,
    firewalled: swarm.dht.firewalled,
    bootstrapped: swarm.dht.bootstrapped,
    conns: swarm.connections?.size,
  };
}

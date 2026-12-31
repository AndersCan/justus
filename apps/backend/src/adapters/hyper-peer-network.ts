import { errText, short, createP2pLog, type P2pLog } from "../p2p-log";
import { createConnectTraces, type ConnectTraces } from "../connect-trace";
import {
  mustWait,
  type MustWaitInput,
  ownRouter,
  type OwnRouterInput,
  routerKind,
  type RouterKind,
  whyFailed,
} from "../connect-why";
import type { ChannelMessage } from "../membership/records";
import type { DriveStore } from "../ports/drive-store";
import type { MayServe, PeerEvent, PeerNetwork } from "../ports/peer-network";
import { emptyAnswersIn, noteAnswerIn } from "./answers-in";
import type { PacedConnection } from "../slow-link/pace-connection";
import { openAnswers } from "./peer-answer";
import { greetPeer } from "./peer-identity";
import { provePeer } from "./peer-proof";
import { openVersion } from "./peer-version";
import { openPicture } from "./peer-picture";
import { XWING_SEED_BYTES, type XwingKeyPair, xwingKeyPair } from "./x-wing";
import { PEER_PROTOCOL } from "../versions";
import { Either } from "@mantaq/utils";
import crypto from "hypercore-crypto";
import Hyperswarm from "hyperswarm";
import { emptyAddressLog, watchAddresses } from "./address-log";

type Handle = { destroy(): void | Promise<void>; flushed?: () => Promise<void> };

/** Backoff for `findPeers`: about two minutes in all, after which Hyperswarm's own 10-minute refresh takes over. */
const REDISCOVER_MS = [500, 1000, 2000, 4000, 8000, 15000, 30000, 60000];
/** While the drive has a peer, `findPeers` only watches: that peer may be a dead connection that has not timed out yet, and when it goes the lookups must start again. */
const WATCH_MS = 5000;
/** A live connection sends a keepalive every 5 s (`connectionKeepAlive`), so silence this long means the peer is gone. */
const DEAD_CONNECTION_MS = 12_000;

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
function codeOf(e: unknown): string | undefined {
  return e instanceof Error && "code" in e && typeof e.code === "string" ? e.code : undefined;
}

/** Debug lines for #2058: what the DHT did on the way to a connection, so a run where no phone connects names why. The watch adds a hook that only notes the router types; Hyperswarm's behaviour is unchanged. */
function watchSwarm(swarm: any, log: P2pLog, traces: ConnectTraces) {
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
    }
    function onClose() {
      if (err) return;
      work.log("connect.close", { peer, ms: Date.now() - startedAt });
      traces.endTry(peerKey, work);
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
  const query = (name: "lookup" | "announce") => {
    const original = dht[name].bind(dht);
    dht[name] = (topic: Uint8Array, ...rest: unknown[]) => {
      if (name === "lookup" && announcing) return original(topic, ...rest);
      if (name === "announce") announcing = true;
      let q: any;
      try {
        q = original(topic, ...rest);
      } finally {
        if (name === "announce") announcing = false;
      }
      const hex = Buffer.from(topic).toString("hex");
      const startedAt = Date.now();
      peersSeen.set(hex, 0);
      peersLogged.set(hex, new Set());
      q.on("error", (e: unknown) =>
        log("lookup.error", { kind: name, topic: short(topic), err: errText(e) }),
      );
      q.on("close", () =>
        log("lookup.done", {
          kind: name,
          topic: short(topic),
          peers: peersSeen.get(hex),
          closest: q.closestNodes?.length,
          ms: Date.now() - startedAt,
        }),
      );
      return q;
    };
  };
  query("lookup");
  query("announce");
  const handlePeer = swarm._handlePeer?.bind(swarm);
  if (handlePeer) {
    swarm._handlePeer = (peer: { publicKey: Uint8Array }, topic: Uint8Array) => {
      const key = toHex(peer.publicKey);
      const ownKey = swarm.keyPair?.publicKey ? toHex(swarm.keyPair.publicKey) : undefined;
      if (key !== ownKey) {
        const hex = toHex(topic);
        peersSeen.set(hex, (peersSeen.get(hex) ?? 0) + 1);
        const logged = peersLogged.get(hex) ?? new Set();
        peersLogged.set(hex, logged);
        if (!logged.has(key)) {
          traces.ofPeer(key).log("lookup.peer", { topic: short(topic), peer: short(key) });
        }
        logged.add(key);
      }
      return handlePeer(peer, topic);
    };
  }
  swarm.on("ban", (info: { publicKey: Uint8Array }, e: unknown) => {
    const key = toHex(info.publicKey);
    const work = traces.ofPeer(key);
    work.log("connect.ban", { peer: short(key), err: errText(e) });
    traces.endTry(key, work);
  });
}

function dhtState(swarm: any) {
  return {
    table: swarm.dht.table?.size,
    firewalled: swarm.dht.firewalled,
    bootstrapped: swarm.dht.bootstrapped,
    conns: swarm.connections.size,
  };
}

function toHex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("hex");
}

/** The swarm's own network, which a phone's system takes away while the app is out of sight. */
export interface PausableNetwork {
  /** Says goodbye to the peers and lets go of the sockets. */
  pause(): Promise<void>;
  /** Opens new sockets and finds the peers again. */
  resume(): Promise<void>;
}

function randomBytes(length: number): Uint8Array {
  return new Uint8Array(crypto.randomBytes(length));
}

export function createHyperPeerNetwork(deps: {
  bootstrap?: string[];
  /** Replicates the drive store over a connection (the store adapter's `replicate`). */
  replicate(conn: unknown, mayOffer?: (discoveryKey: string) => boolean): unknown;
  /** Proves this phone's identity to peers and checks theirs, and holds what a peer asks for until then. Without it no identity is proven. */
  identity?: Pick<DriveStore, "signAsIdentity" | "verifyIdentity"> & {
    holdAsks(conn: { destroy(): void }): { answer(): void };
  };
  log?: P2pLog;
  /** Dev builds: note every address the peer network uses, shown in `debug().addresses`. */
  recordAddresses?: boolean;
  /** Tests only: replace the per-connection channels. */
  greetPeer?: typeof greetPeer;
  openVersion?: typeof openVersion;
  openAnswers?: typeof openAnswers;
  /** Tests only: replace the picture channel. */
  openPicture?: typeof openPicture;
  /** Dev only (`slowlink=`): paces each new connection's bytes before they are used. */
  pace?: (conn: PacedConnection) => void;
}): PeerNetwork & PausableNetwork {
  const sink = deps.log ?? createP2pLog();
  const traces = createConnectTraces({ log: sink, newTrace: () => toHex(randomBytes(3)) });
  /** Lines about a connection carry the trace of the try it came from. */
  const log: P2pLog = (event, fields = {}) =>
    sink(
      event,
      typeof fields.conn === "number" && fields.trace === undefined
        ? { ...fields, trace: traces.ofConn(fields.conn)?.trace }
        : fields,
    );
  const swarm: any = new Hyperswarm(deps.bootstrap ? { bootstrap: deps.bootstrap } : undefined);
  const addresses = deps.recordAddresses ? emptyAddressLog() : undefined;
  // Wrapped before dht-rpc's one-tick bind, so its first sockets are noted.
  if (addresses) watchAddresses(swarm.dht.udx, addresses);
  watchSwarm(swarm, log, traces);
  const joins = new Map<string, Handle>();
  const servedTopics = new Set<string>();
  /** Later joins of a topic that upgraded it to serving; left with it. */
  const extraJoins = new Map<string, Handle[]>();
  const rediscoverTimers = new Set<ReturnType<typeof setTimeout>>();
  const peerIdentities = new Set<string>();
  const answersIn = emptyAnswersIn();
  const conns = new Map<
    number,
    {
      noiseKey?: string;
      identityKey?: string;
      /** The identity the peer proved with its secret key. `identityKey` is only what it says. */
      provenIdentity?: string;
      openedAt: number;
      initiator?: boolean;
      destroy(): void;
      answers?: { send(answer: ChannelMessage): boolean };
      /** Open from the start of the connection; sends wait for the proof. */
      picture?: ReturnType<typeof openPicture>;
      /** A picture that arrived before the proof: handed on once proven, dropped with the connection. */
      heldPicture?: { picture: Uint8Array | undefined };
    }
  >();
  /** The key other phones seal their picture to: new at each start, in memory only. */
  let pictureKeys: ReturnType<typeof xwingKeyPair> | undefined;
  function pictureKeyPair(): XwingKeyPair | undefined {
    pictureKeys ??= xwingKeyPair(randomBytes(XWING_SEED_BYTES));
    return Either.getRight(pictureKeys);
  }
  let connSeq = 0;
  let ownIdentity = "";
  let ownProtocol = PEER_PROTOCOL;
  let mayServe: MayServe | undefined;
  let closed = false;

  /** With a serving rule nothing is replicated before the peer's identity is settled. */
  function replicateTo(conn: any, connId: number, emit: (e: PeerEvent) => void) {
    const rule = mayServe;
    const { identity: prover } = deps;
    const offer = (identity: string | undefined) => {
      try {
        if (rule) deps.replicate(conn, (discoveryKey) => rule({ identity, discoveryKey }));
        else deps.replicate(conn);
      } catch (e: unknown) {
        log("error", { where: "replicate", conn: connId, err: errText(e) });
      }
    };
    if (!rule || !prover) offer(undefined);
    if (!prover) return;
    const held = rule && prover.holdAsks(conn);
    const startedAt = Date.now();
    provePeer(conn, {
      ownIdentity,
      sign: (message) => prover.signAsIdentity(message),
      verify: (proof) => prover.verifyIdentity(proof),
      onSettled(identity) {
        const c = conns.get(connId);
        // Settled by the connection closing.
        if (!c || conn.destroying) return;
        log("identity.proven", {
          conn: connId,
          identity: short(identity),
          ms: Date.now() - startedAt,
        });
        if (identity !== undefined) {
          c.provenIdentity = identity;
          if (isMismatch(c)) return;
          emit({ type: "proven", conn: connId, identity });
          const { heldPicture } = c;
          if (heldPicture) {
            c.heldPicture = undefined;
            emit({ type: "picture", conn: connId, picture: heldPicture.picture });
          }
        } else {
          // The peer refused the proof: nothing is proven, so a held picture is never handed on.
          c.heldPicture = undefined;
        }
        if (!held) return;
        offer(identity);
        held.answer();
      },
      onInvalid: () => log("identity.invalid", { conn: connId }),
      onSilent: () => log("identity.silent", { conn: connId }),
      onSignError: (e) => log("error", { where: "identity.sign", conn: connId, err: errText(e) }),
    });
  }

  /** Closes a connection whose peer says one identity and proves another. */
  function isMismatch(c: {
    identityKey?: string;
    provenIdentity?: string;
    destroy(): void;
  }): boolean {
    if (!c.identityKey || !c.provenIdentity || c.identityKey === c.provenIdentity) return false;
    c.destroy();
    return true;
  }

  function logLeave(topic: string) {
    return (e: unknown) =>
      log("error", { where: "topic.leave", topic: short(topic), err: errText(e) });
  }

  function destroyHandle(topic: string, handle: Handle) {
    try {
      const result = handle.destroy();
      /** `destroy` may return a promise; swallow a rejection so leaving a topic can't raise an unhandled rejection. */
      if (result instanceof Promise) result.catch(logLeave(topic));
    } catch {
      // already destroyed (sync throw on teardown): expected, quiet
    }
  }

  function onConnection(conn: any, emit: (e: PeerEvent) => void) {
    const connId = ++connSeq;
    const noiseKey = Buffer.isBuffer(conn.remotePublicKey)
      ? toHex(conn.remotePublicKey)
      : undefined;
    const openedAt = Date.now();
    conns.set(connId, {
      noiseKey,
      openedAt,
      initiator: conn.isInitiator,
      destroy: () => conn.destroy?.(),
    });
    conn.setTimeout?.(DEAD_CONNECTION_MS);
    conn.on("timeout", () => conn.destroy?.());
    traces.connOpened(connId, { key: noiseKey });
    log("conn.open", { conn: connId, noise: short(noiseKey), initiator: conn.isInitiator });
    conn.on("error", (e: unknown) =>
      log("conn.error", { conn: connId, noise: short(noiseKey), err: errText(e) }),
    );
    conn.on("close", () => {
      conns.delete(connId);
      log("conn.close", { conn: connId, noise: short(noiseKey), ms: Date.now() - openedAt });
      traces.connClosed(connId);
      if (noiseKey) emit({ type: "disconnected", conn: connId, peerKey: noiseKey });
    });
    replicateTo(conn, connId, emit);
    if (noiseKey) {
      emit({
        type: "connected",
        conn: connId,
        peerKey: noiseKey,
        initiator: Boolean(conn.isInitiator),
      });
    }
    try {
      (deps.openVersion ?? openVersion)(conn, ownProtocol, (protocol) =>
        emit({ type: "version", conn: connId, protocol }),
      );
    } catch (e: unknown) {
      log("error", { where: "version.open", conn: connId, err: errText(e) });
    }
    try {
      (deps.greetPeer ?? greetPeer)(conn, Buffer.from(ownIdentity, "hex"), (key) => {
        const identityKey = toHex(key);
        const isNew = !peerIdentities.has(identityKey) && identityKey !== ownIdentity;
        log("identity.learned", { conn: connId, identity: short(identityKey), new: isNew });
        const c = conns.get(connId);
        if (c) c.identityKey = identityKey;
        if (c && isMismatch(c)) return;
        if (isNew) peerIdentities.add(identityKey);
        emit({ type: "identified", conn: connId, identityKey });
      });
    } catch (e: unknown) {
      log("error", { where: "identity.greet", conn: connId, err: errText(e) });
    }
    try {
      const keyPair = pictureKeyPair();
      if (!keyPair) throw new Error("no key pair for pictures");
      let hasLoggedIgnored = false;
      const channel = (deps.openPicture ?? openPicture)({
        conn,
        keyPair,
        random: randomBytes,
        onIgnored(bytes) {
          // Once per connection: the peer decides how many it sends.
          if (hasLoggedIgnored) return;
          hasLoggedIgnored = true;
          log("picture.ignored", { conn: connId, bytes: bytes.length });
        },
        onPicture(picture) {
          const c = conns.get(connId);
          if (!c) return;
          // Unproven: hold the latest until the proof settles, else it is dropped with the connection.
          if (c.provenIdentity === undefined) c.heldPicture = { picture };
          else emit({ type: "picture", conn: connId, picture });
        },
      });
      const c = conns.get(connId);
      if (c) c.picture = channel;
    } catch (e: unknown) {
      log("error", { where: "picture.open", conn: connId, err: errText(e) });
    }
    try {
      const channel = (deps.openAnswers ?? openAnswers)(conn, (value) => {
        noteAnswerIn(answersIn, { at: Date.now(), conn: connId, value });
        emit({ type: "answer", conn: connId, value });
      });
      const c = conns.get(connId);
      if (c) c.answers = channel;
    } catch (e: unknown) {
      log("error", { where: "answer.open", conn: connId, err: errText(e) });
    }
  }

  type Watch = {
    hasPeer: () => boolean;
    info: { drive: string; peers?: () => number | undefined } | undefined;
    attempt: number;
    /** True while the drive has a peer and the loop only checks that it stays. */
    watching: boolean;
    timer: ReturnType<typeof setTimeout> | undefined;
  };
  /** One lookup loop per topic: repeat calls join it instead of starting another. */
  const watches = new Map<string, Watch>();
  /** The last lookup asked for per topic, also after it gave up. */
  const wanted = new Map<string, Pick<Watch, "hasPeer" | "info">>();

  function stopWatch(topic: string) {
    const watch = watches.get(topic);
    if (!watch) return;
    if (watch.timer) {
      clearTimeout(watch.timer);
      rediscoverTimers.delete(watch.timer);
    }
    watches.delete(topic);
  }

  function schedule(topic: string, watch: Watch, ms: number) {
    const timer = setTimeout(() => tick(topic, watch), ms);
    watch.timer = timer;
    rediscoverTimers.add(timer);
  }

  function tick(topic: string, watch: Watch) {
    if (watch.timer) rediscoverTimers.delete(watch.timer);
    if (closed || !joins.has(topic)) {
      watches.delete(topic);
      return;
    }
    if (watch.hasPeer()) {
      watch.watching = true;
      schedule(topic, watch, WATCH_MS);
      return;
    }
    if (watch.watching) {
      watch.watching = false;
      watch.attempt = 0;
    }
    const { info } = watch;
    log("rediscover.attempt", {
      drive: short(info?.drive),
      topic: short(topic),
      n: watch.attempt + 1,
      peers: info?.peers?.(),
    });
    try {
      void Promise.resolve(swarm.status?.(Buffer.from(topic, "hex"))?.refresh()).catch((e) =>
        log("error", { where: "rediscover.refresh", topic: short(topic), err: errText(e) }),
      );
    } catch {
      // discovery gone (topic left meanwhile): expected, quiet
    }
    if (++watch.attempt >= REDISCOVER_MS.length) {
      log("rediscover.giveup", { drive: short(info?.drive), topic: short(topic) });
      watches.delete(topic);
      return;
    }
    schedule(topic, watch, REDISCOVER_MS[watch.attempt]);
  }

  function lookFor(topic: string, { hasPeer, info }: Pick<Watch, "hasPeer" | "info">) {
    const running = watches.get(topic);
    if (running) {
      running.hasPeer = hasPeer;
      running.info = info;
      if (!running.watching) running.attempt = 0;
      return;
    }
    const watch: Watch = { hasPeer, info, attempt: 0, watching: false, timer: undefined };
    watches.set(topic, watch);
    schedule(topic, watch, REDISCOVER_MS[0]);
  }

  function leave(topic: string) {
    wanted.delete(topic);
    stopWatch(topic);
    const handle = joins.get(topic);
    if (!handle) return;
    joins.delete(topic);
    servedTopics.delete(topic);
    log("topic.leave", { topic: short(topic) });
    for (const extra of extraJoins.get(topic) ?? []) destroyHandle(topic, extra);
    extraJoins.delete(topic);
    destroyHandle(topic, handle);
  }

  let lastSwitch = Promise.resolve();
  /** One at a time: a resume during an unfinished suspend would leave the DHT suspended. */
  function switchNetwork(name: "suspend" | "resume"): Promise<void> {
    lastSwitch = lastSwitch
      .then(() => (closed ? undefined : swarm[name]()))
      .then(() => {
        if (closed) return;
        log(`network.${name}`, dhtState(swarm));
        // The radio may need a while: a lookup that gave up before the phone was left starts over.
        if (name === "resume") for (const [topic, watch] of wanted) lookFor(topic, watch);
      })
      .catch((error: unknown) => log("error", { where: `network.${name}`, err: errText(error) }));
    return lastSwitch;
  }

  return {
    pause: () => switchNetwork("suspend"),
    resume: () => switchNetwork("resume"),
    peerKey() {
      return toHex(swarm.keyPair.publicKey);
    },
    start(identityKey, onEvent, protocol, rule) {
      mayServe = rule;
      ownIdentity = identityKey;
      if (protocol !== undefined) ownProtocol = protocol;
      swarm.on("connection", (conn: any) => {
        deps.pace?.(conn);
        onConnection(conn, onEvent);
      });
    },
    sendAnswer(conn, answer) {
      return conns.get(conn)?.answers?.send(answer) ?? false;
    },
    sendPicture(conn, picture) {
      const c = conns.get(conn);
      if (!c?.provenIdentity || !c.picture) return false;
      const [error] = c.picture.send(picture);
      return !error;
    },
    drop(conn) {
      conns.get(conn)?.destroy();
    },
    servingChanged(identity) {
      for (const c of [...conns.values()]) {
        if ((c.provenIdentity ?? c.identityKey) === identity) c.destroy();
      }
    },
    join(topic, opts) {
      if (closed) return;
      const existing = joins.get(topic);
      /** A topic first joined as a client only must still announce when a later caller asks to serve on it. Hyperswarm adds the second join as a session of the same discovery and re-announces. */
      if (existing && !(opts.server && !servedTopics.has(topic))) return;
      const handle: Handle = swarm.join(Buffer.from(topic, "hex"), {
        server: opts.server,
        client: true,
      });
      if (opts.server) servedTopics.add(topic);
      if (existing) {
        log("topic.upgrade", { topic: short(topic) });
        extraJoins.set(topic, [...(extraJoins.get(topic) ?? []), handle]);
        return;
      }
      joins.set(topic, handle);
      log("topic.join", { topic: short(topic), served: opts.server, ...dhtState(swarm) });
      // Fire-and-forget: never block setup on DHT bootstrap.
      const joinedAt = Date.now();
      void handle
        .flushed?.()
        .then(() => log("topic.flushed", { topic: short(topic), ms: Date.now() - joinedAt }))
        .catch((e) =>
          log("error", { where: "topic.flushed", topic: short(topic), err: errText(e) }),
        );
    },
    leave,
    findPeers(topic, hasPeer, info) {
      wanted.set(topic, { hasPeer, info });
      lookFor(topic, { hasPeer, info });
    },
    connectionCount() {
      return swarm.connections.size;
    },
    debug() {
      return {
        ...(addresses
          ? { addresses, announced: { host: swarm.dht.host, port: swarm.dht.port } }
          : {}),
        swarmKey: toHex(swarm.keyPair.publicKey),
        swarmConnections: swarm.connections.size,
        connections: [...conns].map(([conn, c]) => ({
          conn,
          noiseKey: c.noiseKey ?? null,
          identityKey: c.identityKey ?? null,
          provenIdentity: c.provenIdentity ?? null,
          initiator: c.initiator ?? null,
          openedAt: c.openedAt,
        })),
        peerIdentities: [...peerIdentities],
        joins: [...joins.keys()].map((topic) => ({
          topic,
          served: servedTopics.has(topic),
          extraJoins: extraJoins.get(topic)?.length ?? 0,
        })),
        rediscoverTimers: rediscoverTimers.size,
        answersIn: [...answersIn],
      };
    },
    async close() {
      if (closed) return;
      closed = true;
      for (const timer of rediscoverTimers) clearTimeout(timer);
      rediscoverTimers.clear();
      for (const topic of joins.keys()) leave(topic);
      try {
        await swarm.destroy();
      } catch {
        // already closed
      }
    },
  };
}

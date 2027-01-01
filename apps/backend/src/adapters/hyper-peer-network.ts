import { errText, short, createP2pLog, type P2pLog } from "../p2p-log";
import { createConnectTraces } from "../connect-trace";
import type { ChannelMessage } from "../membership/records";
import type { DriveStore } from "../ports/drive-store";
import type { MayServe, PeerEvent, PeerNetwork } from "../ports/peer-network";
import type { PeerWatch, TrailStep } from "../ports/peer-watch";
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
import { followNetwork } from "./look/follow-network";
import { stopQuickRedial } from "./look/no-quick-redial";
import { createSearchLoop } from "./look/search-loop";
import { dhtState, knownNodes, watchSwarm } from "./swarm-trail";

type Handle = { destroy(): void | Promise<void>; flushed?: () => Promise<void> };

/** A search that `lookOnce` has open, until its timer or the album's end. */
interface OpenLook {
  session: Handle;
  timer: ReturnType<typeof setTimeout>;
}

/** How long `lookOnce` keeps its search open, so that a phone it named can be tried more than once. */
const LOOK_MS = 60_000;
/** A live connection sends a keepalive every 5 s (`connectionKeepAlive`), so silence this long means the peer is gone. */
const DEAD_CONNECTION_MS = 12_000;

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
}): PeerNetwork & PausableNetwork & PeerWatch {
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
  let hearStep: ((step: TrailStep) => void) | undefined;
  function tell(step: TrailStep): void {
    if (step.type === "dialFailed") stopQuickRedial(swarm, step);
    try {
      hearStep?.(step);
    } catch (error: unknown) {
      // A listener's failure is its own: the connection goes on.
      log("error", { where: "trail", err: errText(error) });
    }
  }
  watchSwarm(swarm, { log, traces, tell });
  const joins = new Map<string, Handle>();
  const servedTopics = new Set<string>();
  /** Later joins of a topic that upgraded it to serving; left with it. */
  const extraJoins = new Map<string, Handle[]>();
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
      /** The bytes it carried so far. */
      carried(): { received: number; sent: number };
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
      carried: () => ({
        received: conn.rawStream?.bytesReceived ?? 0,
        sent: conn.rawStream?.bytesTransmitted ?? 0,
      }),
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

  const searches = createSearchLoop({
    lookUp(topic) {
      try {
        void Promise.resolve(swarm.status?.(Buffer.from(topic, "hex"))?.refresh()).catch((e) =>
          log("error", { where: "rediscover.refresh", topic: short(topic), err: errText(e) }),
        );
      } catch {
        // discovery gone (topic left meanwhile): expected, quiet
      }
    },
    isJoined: (topic) => joins.has(topic),
    isOnline,
    log,
  });
  /** The system took the sockets: what the network does then is no news, and `resume` searches again by itself. */
  let paused = false;
  const stopFollowing = followNetwork(swarm.dht, {
    onNews(reason) {
      if (!paused) searches.startOver(reason);
    },
  });

  function isOnline(): boolean {
    return swarm.dht.online !== false;
  }

  /** The searches `lookOnce` has open, by topic. */
  const looks = new Map<string, OpenLook>();

  function endLook(topic: string) {
    const look = looks.get(topic);
    if (!look) return;
    looks.delete(topic);
    clearTimeout(look.timer);
    destroyHandle(topic, look.session);
  }

  function leave(topic: string) {
    searches.forget(topic);
    endLook(topic);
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
    paused = name === "suspend";
    lastSwitch = lastSwitch
      .then(() => (closed ? undefined : swarm[name]()))
      .then(() => {
        if (closed) return;
        log(`network.${name}`, dhtState(swarm));
        // The radio may need a while: a lookup that gave up before the phone was left starts over.
        if (name === "suspend") return;
        searches.findAgain();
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
      searches.find(topic, { hasPeer, info });
    },
    connectionCount() {
      return swarm.connections.size;
    },
    onTrail(listener) {
      hearStep = listener;
    },
    traffic() {
      return [...conns.values()].flatMap((c) => {
        if (c.noiseKey === undefined) return [];
        const identity = c.provenIdentity;
        return [{ peerKey: c.noiseKey, ...(identity && { identity }), ...c.carried() }];
      });
    },
    lookOnce(topic) {
      if (closed || looks.has(topic)) return;
      const session: Handle = swarm.join(Buffer.from(topic, "hex"), {
        server: false,
        client: true,
      });
      looks.set(topic, { session, timer: setTimeout(() => endLook(topic), LOOK_MS) });
    },
    knownNodes: () => knownNodes(swarm),
    isOnline,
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
        rediscoverTimers: searches.timerCount(),
        answersIn: [...answersIn],
      };
    },
    async close() {
      if (closed) return;
      closed = true;
      stopFollowing();
      searches.stop();
      for (const { timer } of looks.values()) clearTimeout(timer);
      looks.clear();
      for (const topic of joins.keys()) leave(topic);
      try {
        await swarm.destroy();
      } catch {
        // already closed
      }
    },
  };
}

/**
 * The peer network boundary (#200): everything the app needs from Hyperswarm
 * and the identity greeting, and nothing else. Keys and topics are lowercase
 * hex strings. Replicating drives over a connection is the adapter's
 * `replicate` dependency, wired by the composition root; it is not part of
 * this port.
 */
import type { ChannelMessage } from "../membership/records";

export type PeerEvent =
  /** `peerKey` is the peer's per-boot noise key, never a drive key. */
  | { type: "connected"; conn: number; peerKey: string; initiator: boolean }
  /** The peer told us its identity drive key on connection `conn`. */
  | { type: "identified"; conn: number; identityKey: string }
  /** The peer announced the peer protocol number it speaks. Arrives before `identified`. */
  | { type: "version"; conn: number; protocol: number }
  /** A raw message on the answer channel; the caller validates it. */
  | { type: "answer"; conn: number; value: unknown }
  /** The peer proved `identity` with its secret key on connection `conn`. Arrives before any `picture` of that connection. */
  | { type: "proven"; conn: number; identity: string }
  /** The peer's profile picture (JPEG bytes), or `undefined` for none. Only on a proven connection. */
  | { type: "picture"; conn: number; picture: Uint8Array | undefined }
  | { type: "disconnected"; conn: number; peerKey: string };

/** Asked before a core of ours is offered or answered on a connection. */
export type MayServe = (ask: {
  /** The peer's identity drive key, proven with its secret key on this connection. Undefined when the peer gave no proof. */
  identity: string | undefined;
  /** The core's discovery key, 64 hex. A drive has two cores: its file index and its blobs. */
  discoveryKey: string;
}) => boolean;

export type PeerNetwork = {
  /** Own noise key. A new one every boot. */
  peerKey(): string;
  /**
   * Starts greeting peers with `identityKey` and reporting connections. Call once, before joining topics.
   * `protocol` is the peer protocol number announced to each peer.
   * `mayServe` decides which cores each peer gets; without it every peer gets every core.
   */
  start(
    identityKey: string,
    onEvent: (e: PeerEvent) => void,
    protocol?: number,
    mayServe?: MayServe,
  ): void;
  /** `mayServe` now answers differently for this identity: closes its connections, and they open again under the new answer. */
  servingChanged(identity: string): void;
  /** Sends an answer on the answer channel of connection `conn`. False when the channel is not open. */
  sendAnswer(conn: number, answer: ChannelMessage): boolean;
  /** Sends this phone's picture (JPEG bytes, or `undefined` for none) to connection `conn`. False when it is gone or not proven. */
  sendPicture(conn: number, picture: Uint8Array | undefined): boolean;
  /** Closes connection `conn`. */
  drop(conn: number): void;
  /** Idempotent. Joining a client-only topic again with `server: true` starts announcing it. */
  join(topic: string, opts: { server: boolean }): void;
  /** Idempotent. */
  leave(topic: string): void;
  /**
   * Watches the topic: while `hasPeer()` is true it only re-checks every few
   * seconds; once it is false (a dead connection closed) it re-runs the lookup
   * with backoff, because Hyperswarm only looks a topic up again every 10
   * minutes. One watch per topic: a repeat call reuses it. `leave` ends it.
   */
  findPeers(
    topic: string,
    hasPeer: () => boolean,
    /** Logged on each attempt: the drive behind the topic and how many peers it has. */
    info?: { drive: string; peers?: () => number | undefined },
  ): void;
  connectionCount(): number;
  debug(): Record<string, unknown>;
  close(): Promise<void>;
};

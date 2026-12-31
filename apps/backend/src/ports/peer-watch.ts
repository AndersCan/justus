/**
 * What the peer network can say about itself while it looks for people: each step on the way to a connection, and how
 * much each connection carried. Only told, never needed to connect. Keys and topics are lowercase hex strings.
 */
import type { ConnectWhy } from "../connect-why";

export type TrailStep =
  /** A computer on the network answered one of this phone's searches. `node` is a name for it, not its address. */
  | { type: "answered"; node: string }
  /** A search named a phone on `topic`, for the first time in that search. */
  | { type: "found"; topic: string; peerKey: string }
  /** A search of `topic` ran to its end with at least one answer; `phones` are those it named, each once. */
  | { type: "lookedUp"; topic: string; phones: string[] }
  /** This phone tries to connect to `peerKey`. */
  | { type: "dialing"; peerKey: string }
  /** That try ended without a connection. */
  | { type: "dialFailed"; peerKey: string; why: ConnectWhy }
  /** This phone gave that try up itself, as when the app goes out of sight. It says nothing of the other phone. */
  | { type: "dialDropped"; peerKey: string };

/** An open connection, with the bytes it carried since it opened. */
export interface ConnTraffic {
  peerKey: string;
  /** The person behind it, once they proved it. */
  identity?: string;
  /** Bytes that arrived here. */
  received: number;
  /** Bytes this phone sent. */
  sent: number;
}

export interface PeerWatch {
  /** Searches `topic` once now, also when it is joined already, and leaves no lasting join behind. */
  lookOnce(topic: string): void;
  /** Hears every step from now on. One listener: a second replaces the first. */
  onTrail(listener: (step: TrailStep) => void): void;
  /** One entry per open connection; one phone can have two for a moment. */
  traffic(): ConnTraffic[];
  /** The computers on the network this phone knows now, named as in `answered`. */
  knownNodes(): string[];
  /** False once nothing on the network answers this phone any more. */
  isOnline(): boolean;
}

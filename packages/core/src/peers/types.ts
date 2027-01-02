/**
 * Why this phone does not reach a peer.
 * - `notFound`: the network was asked, and nobody has seen their phone.
 * - `noAnswer`: their phone was seen, but does not answer.
 * - `blocked`: both phones are there, and the networks between them let nothing through.
 * - `mustWait`: both phones are there, and the next try has to wait.
 * - `unclear`: the try failed, and nothing says why.
 */
export type PeerTrouble = "notFound" | "noAnswer" | "blocked" | "mustWait" | "unclear";

export type PeerLinkState = "looking" | "trying" | "connected" | "stuck";

/** Where this phone stands with one peer. */
export interface PeerLink {
  state: PeerLinkState;
  /** Always with `stuck`. With `trying`: how the last try ended, unset on the first. */
  trouble?: PeerTrouble;
}

/** Bytes over the connections open now; they start over when a connection does. */
export interface PeerTraffic {
  received: number;
  sent: number;
}

/** Somebody this phone shares an album with, or a computer of the person who holds it. */
export interface Peer {
  /** Their identity, by which a friend's saved name and picture are found; the key of their drive until this phone knows it. */
  id: string;
  /** What they call themselves; empty when this phone never read it. */
  name: string;
  /** The names of the albums shared with them, by name. */
  albums: string[];
  /** Set on a computer of this person. */
  isOwnComputer?: true;
  /** With `isOwnComputer`: it is a phone that was added as one. */
  isPhone?: true;
  link: PeerLink;
  /** Set only while connected. */
  traffic?: PeerTraffic;
}

/** Everything the Peers page shows, as it stands at `now`. */
export interface PeersReport {
  /** This phone's clock, ms. */
  now: number;
  /** False when nothing on the network answers this phone. */
  isOnline: boolean;
  /** The computers on the network this phone knows, each by a name that says nothing of its address. */
  known: string[];
  /** Those that answered a search in the last seconds, newest first. */
  answered: { node: string; at: number }[];
  peers: Peer[];
}

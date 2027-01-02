import type { ConnectWhy } from "../../connect-why";

interface RedialSwarm {
  /** Hyperswarm's peers by hex key. */
  peers: ReadonlyMap<string, { reconnect(isWanted: boolean): void }>;
}

interface FailedDial {
  /** Hex, as the trail gives it. */
  peerKey: string;
  why: ConnectWhy;
}

/**
 * After a dial that cannot work from this network, tells Hyperswarm not to redial that peer by itself.
 * Call it on the dial's error, before its close. Only `both-routers-changing` stops the redials; other reasons
 * leave them on, and an unknown peer is a no-op.
 */
export function stopQuickRedial(swarm: RedialSwarm, dial: FailedDial): void {
  if (dial.why !== "both-routers-changing") return;
  swarm.peers.get(dial.peerKey)?.reconnect(false);
}

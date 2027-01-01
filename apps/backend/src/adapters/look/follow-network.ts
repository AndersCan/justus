/** The part of the DHT node that says how the network is. */
export interface NetworkSource {
  /** False once nothing on the network answers; not set yet counts as online. */
  online?: boolean;
  on(event: "network-change" | "network-update", listener: () => void): unknown;
  off(event: "network-change" | "network-update", listener: () => void): unknown;
}

export type NetworkReason = "changed" | "back";

interface FollowNetworkOptions {
  onNews: (reason: NetworkReason) => void;
}

/**
 * Calls `onNews` when a search that found nobody may work again, and returns a function that stops listening.
 * Hyperswarm retries on "network-change" but never when the network answers again, so "back" is added here.
 * Callers get "back" only after the network was seen offline and is seen online at the next update.
 */
export function followNetwork(source: NetworkSource, options: FollowNetworkOptions): () => void {
  let wasOnline = followNetworkOnline(source);
  function onChange(): void {
    wasOnline = followNetworkOnline(source);
    options.onNews("changed");
  }
  function onUpdate(): void {
    const isOnline = followNetworkOnline(source);
    const cameBack = isOnline && !wasOnline;
    wasOnline = isOnline;
    if (cameBack) options.onNews("back");
  }
  source.on("network-change", onChange);
  source.on("network-update", onUpdate);
  return () => {
    source.off("network-change", onChange);
    source.off("network-update", onUpdate);
  };
}

function followNetworkOnline(source: NetworkSource): boolean {
  return source.online !== false;
}

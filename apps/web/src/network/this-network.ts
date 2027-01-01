import type { NetworkStatus } from "@justus/core";

let lastStatus: NetworkStatus | undefined;
const listeners = new Set<() => void>();

/** Remembers the connection this phone reported last, and tells who listens. */
export function networkSeen(status: NetworkStatus): void {
  lastStatus = status;
  for (const listener of listeners) {
    listener();
  }
}

/** Calls back after each report. Returns a function that stops listening. */
export function onNetworkSeen(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Whether this phone is on mobile data. Not known yet counts as mobile data, the careful side. */
export function isOnMobileData(): boolean {
  return lastStatus?.mobileData ?? true;
}

/** Whether this phone has reported that it is on mobile data. Not known yet counts as not. */
export function isKnownMobileData(): boolean {
  return lastStatus?.mobileData === true;
}

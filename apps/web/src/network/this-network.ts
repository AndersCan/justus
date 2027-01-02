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

/** What this phone reported last of being on mobile data; undefined when it has not. */
export function reportedMobileData(): boolean | undefined {
  return lastStatus?.mobileData;
}

/** Whether this phone has reported that it is on mobile data. Not known yet counts as not. */
export function isKnownMobileData(): boolean {
  return reportedMobileData() === true;
}

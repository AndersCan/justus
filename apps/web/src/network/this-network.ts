import type { NetworkStatus } from "@justus/core";

let lastStatus: NetworkStatus | undefined;

/** Remembers the connection this phone reported last. */
export function networkSeen(status: NetworkStatus): void {
  lastStatus = status;
}

/** Whether this phone is on mobile data. Not known yet counts as mobile data, the careful side. */
export function isOnMobileData(): boolean {
  return lastStatus?.mobileData ?? true;
}

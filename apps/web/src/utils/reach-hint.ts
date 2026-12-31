import type { SyncStatus } from "@justus/core";
import type { PresenceClock } from "./presence";

/** How long an album says it is connecting, with nobody reachable, before it says nobody is connected. */
export const CONNECTING_FOR_MS = 15_000;
/** How long nobody reachable must last before a return to the app keeps "nobody is connected" instead of connecting again. */
export const GIVEN_UP_HOLDS_MS = 30_000;

/** Nobody else in the open album can be reached, since this time. */
interface Unreached {
  since: number;
}

/** The time now, and since when nobody can be reached. */
export type ReachClock = PresenceClock & { unreached?: Unreached | undefined };

function hasPassed(clock: ReachClock, waitMs: number): boolean {
  return clock.unreached !== undefined && clock.now - clock.unreached.since >= waitMs;
}

/** True once the first wait is over with nobody reachable, so the album may say nobody is connected. */
export function connectionGivenUp(clock: ReachClock): boolean {
  return hasPassed(clock, CONNECTING_FOR_MS);
}

/** True once nobody has been reachable for the hold, so a return to the app keeps the count going. */
export function givenUpHolds(clock: ReachClock): boolean {
  return hasPassed(clock, GIVEN_UP_HOLDS_MS);
}

/**
 * Who we are failing to reach, or null when nothing needs saying: the album has
 * other members and none of them is connected. Returns the name to mention (the
 * Admin first, since a pending join waits on them), or "" when no name is known.
 * Time-based only; the app never tries to detect the network type.
 */
export function unreachableMember(status: SyncStatus | null): string | null {
  const others = (status?.members ?? []).slice(1);
  if (others.length === 0 || others.some((m) => m.connected)) return null;
  const target = others.find((m) => m.admin) ?? others[0];
  return target.name && target.name !== "Unknown device" ? target.name : "";
}

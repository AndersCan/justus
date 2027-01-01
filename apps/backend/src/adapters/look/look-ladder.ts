/** Waits before each lookup for a topic without a peer: about two minutes in all, then Hyperswarm's own refresh takes over. */
export const FULL_LADDER_MS: readonly number[] = [500, 1000, 2000, 4000, 8000, 15000, 30000, 60000];

/** The same, after the network changed or came back. Short, because a phone on the move changes network often. */
export const RESTART_LADDER_MS: readonly number[] = [500, 15000, 60000];

interface NextLookOptions {
  /** Index of the lookup just made. */
  done: number;
  /** Whether anything on the network answers. */
  isOnline: boolean;
}

/**
 * The index in `ladder` of the lookup after the one at `done`; undefined when the search stops at the last step.
 * Offline, it skips ahead to the first step of 30 s or more, so a search that finds no network waits long enough.
 * A ladder with no step of 30 s or more gives `done + 1` offline as well.
 */
export function nextLook(ladder: readonly number[], options: NextLookOptions): number | undefined {
  const next = options.done + 1;
  if (next >= ladder.length) return undefined;
  if (options.isOnline) return next;
  const slowMs = 30000;
  const nextWaitMs = ladder[next] ?? 0;
  if (nextWaitMs >= slowMs) return next;
  const firstSlow = ladder.findIndex((waitMs) => waitMs >= slowMs);
  return firstSlow === -1 ? next : firstSlow;
}

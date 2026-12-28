import type { HolderMark, HolderMember, PhotoHolders } from "@justus/core";
import { ORIGINAL_QUIET_AFTER_MS } from "../photos/holders.ts";

export interface MarkOptions {
  now: number;
}

/** Further ahead than this, the time was noted under a clock that was wrong. */
const CLOCK_AHEAD_MS = 24 * 60 * 60 * 1000;

function isSeenLately(holder: HolderMember, options: MarkOptions): boolean {
  if (holder.connected) return true;
  if (holder.lastSeenAt === undefined) return false;
  const ago = options.now - holder.lastSeenAt;
  return ago >= -CLOCK_AHEAD_MS && ago < ORIGINAL_QUIET_AFTER_MS;
}

/**
 * Who else has an original that is on this phone. Only another person's own note counts, the adder's too.
 * `elsewhere`: one of them is connected or was seen in the last 30 days. `notSeenLately`: longer ago or never.
 * `onlyHere`: nobody, or this phone was removed and hears no other.
 */
export function markOf(holders: PhotoHolders, options: MarkOptions): HolderMark {
  if (holders.kind === "removed") return "onlyHere";
  const noted = [...holders.others, ...holders.quiet];
  if (noted.length === 0) return "onlyHere";
  return noted.some((holder) => isSeenLately(holder, options)) ? "elsewhere" : "notSeenLately";
}

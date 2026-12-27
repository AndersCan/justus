import type { HolderMark, PhotoHolders } from "@justus/core";

export interface MarkOptions {
  now: number;
}

/**
 * Who else has an original that is on this phone. Only another person's own note counts, the adder's too.
 * `elsewhere`: one of them is connected or was seen in the last 30 days. `notSeenLately`: longer ago or never.
 * `onlyHere`: nobody, or this phone was removed and hears no other.
 */
export function markOf(_holders: PhotoHolders, _options: MarkOptions): HolderMark {
  throw new Error("not built yet");
}

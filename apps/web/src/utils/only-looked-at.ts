import type { FolderSummary } from "@justus/core";

/** An album that stays on this phone to look at: its Admin removed this phone, or it is from an old version of Justus. */
export function isOnlyLookedAt(album: Pick<FolderSummary, "notice"> | undefined): boolean {
  return album?.notice?.kind === "removed" || album?.notice?.kind === "oldVersion";
}

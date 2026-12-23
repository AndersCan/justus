/** Whether a listed person is one the Admin has removed since. Pure. */
import type { Removal } from "../membership/records.ts";

export interface WasRemovedOptions {
  /** Whose entry it is; undefined when not known yet. */
  identity: string | undefined;
  /** When the entry was made, in ms since epoch; undefined in entries from before it was kept. */
  addedAt: number | undefined;
}

/**
 * True for an entry made before the person was removed. One made after it is
 * someone the Admin let back in, even when the note of the removal is still
 * there because the app closed before it was cleared.
 */
export function wasRemoved(
  removals: Readonly<Record<string, Removal>> | undefined,
  options: WasRemovedOptions,
): boolean {
  const { identity, addedAt } = options;
  const removal = identity === undefined ? undefined : removals?.[identity];
  return removal !== undefined && (addedAt ?? 0) <= removal.at;
}

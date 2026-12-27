import type { FolderSummary } from "@justus/core";

/** A home computer: the helper behind one or more albums, read once per identity. */
export interface HomeComputer {
  identity: string;
  name: string | undefined;
  connected: boolean;
  lastSeenAt?: number;
}

/**
 * One entry per helper identity, in album order. Identities compare in lower case, as
 * utils/computer-choice.ts does. Connected when any album's helper is; lastSeenAt is the newest;
 * the name is the first one that is set.
 */
export function homeComputers(albums: readonly FolderSummary[]): HomeComputer[] {
  const byIdentity = new Map<string, HomeComputer>();
  for (const { helper } of albums) {
    if (!helper) continue;
    const key = helper.identity.toLowerCase();
    const seen = byIdentity.get(key);
    if (!seen) {
      byIdentity.set(key, {
        identity: helper.identity,
        name: helper.name || undefined,
        connected: helper.connected,
        lastSeenAt: helper.lastSeenAt,
      });
      continue;
    }
    seen.connected ||= helper.connected;
    seen.name ||= helper.name || undefined;
    seen.lastSeenAt = newest(seen.lastSeenAt, helper.lastSeenAt);
  }
  return [...byIdentity.values()];
}

function newest(a: number | undefined, b: number | undefined): number | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return Math.max(a, b);
}

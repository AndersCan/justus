import type { LinkTime, Removal } from "./records";

type Removals = Record<string, Removal>;

/** The times an album saved by this phone's clock. */
export interface SavedTimes {
  invite?: { code: string; owner?: string; links?: LinkTime[] };
  removals?: Removals;
  unknownRemovals?: Removals;
}

interface NowOptions {
  now: number;
}

function removalsBefore(removals: Removals, options: NowOptions): Removals {
  const { now } = options;
  return Object.fromEntries(
    Object.entries(removals).map(([who, removal]) => {
      return [who, { ...removal, at: Math.min(removal.at, now - 1) }];
    }),
  );
}

/**
 * Whether a link is from before a Remove goes by their times, so after a clock that ran ahead was put right
 * every new link would count as older than that Remove. Times still to come are moved to just before now: a
 * link that was older than a Remove stays so.
 */
export function withoutFutureTimes(saved: SavedTimes, options: NowOptions): SavedTimes {
  const { now } = options;
  const { invite, removals, unknownRemovals } = saved;
  const links = invite?.links?.map((link) => ({ ...link, from: Math.min(link.from, now - 1) }));
  return {
    ...(invite && { invite: { ...invite, ...(links && { links }) } }),
    ...(removals && { removals: removalsBefore(removals, options) }),
    ...(unknownRemovals && { unknownRemovals: removalsBefore(unknownRemovals, options) }),
  };
}

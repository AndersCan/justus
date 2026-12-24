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

/** Each time as it is to be saved: all before `now`, and in the same order as they were. */
function timesBefore(times: readonly number[], options: NowOptions): Map<number, number> {
  let next = options.now;
  const moved = new Map<number, number>();
  for (const time of [...new Set(times)].toSorted((a, b) => b - a)) {
    next = Math.min(time, next - 1);
    moved.set(time, next);
  }
  return moved;
}

function removalsMoved(removals: Removals, moved: ReadonlyMap<number, number>): Removals {
  return Object.fromEntries(
    Object.entries(removals).map(([who, removal]) => {
      return [who, { ...removal, at: moved.get(removal.at) ?? removal.at }];
    }),
  );
}

/**
 * Whether a link is from before a Remove goes by their times, so after a clock that ran ahead was put right
 * every new link would count as older than that Remove. Times still to come are moved to just before now, and
 * keep their order: a link that was older than a Remove stays so, and a later one stays later.
 */
export function withoutFutureTimes(saved: SavedTimes, options: NowOptions): SavedTimes {
  const { invite, removals, unknownRemovals } = saved;
  const removedAt = [removals, unknownRemovals].flatMap((kept) => Object.values(kept ?? {}));
  const moved = timesBefore(
    [...(invite?.links ?? []).map(({ from }) => from), ...removedAt.map(({ at }) => at)],
    options,
  );
  const links = invite?.links?.map((link) => ({
    ...link,
    from: moved.get(link.from) ?? link.from,
  }));
  return {
    ...(invite && { invite: { ...invite, ...(links && { links }) } }),
    ...(removals && { removals: removalsMoved(removals, moved) }),
    ...(unknownRemovals && { unknownRemovals: removalsMoved(unknownRemovals, moved) }),
  };
}

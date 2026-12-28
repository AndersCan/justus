/** When something a computer keeps for a while goes, also with a clock that is wrong or jumps. */
export interface EndDate {
  /** When it goes, by the clock at `countedAt` (ms). */
  endsAt: number;
  /** When the computer looked last at how long is left (ms). */
  countedAt?: number;
}

export interface NowOptions {
  now: number;
}

/**
 * The most that one look takes off. The computer looks at each start and every few hours, so one that is on counts
 * every day in full, and one that was off counts one day: nothing goes that its person had no time to find.
 */
const MAX_COUNTED_MS = 24 * 60 * 60_000;

/** The same date after a look at `now`: later by as much as the clock went ahead of the time that counts. */
export function countOn(date: EndDate, options: NowOptions): Required<EndDate> {
  const { now } = options;
  const { endsAt, countedAt = now } = date;
  const passed = now - countedAt;
  const counted = Math.min(Math.max(passed, 0), MAX_COUNTED_MS);
  return { endsAt: endsAt + passed - counted, countedAt: now };
}

const HOUR_MS = 3_600_000;

export interface HourlyLimitDeps {
  /** How often in an hour. */
  max: number;
  now(): number;
}

/** How often each person may do one thing here. */
export interface HourlyLimit {
  /** Counts one. False, counting nothing, when this person had `max` in the last hour. */
  take(person: string): boolean;
}

export function createHourlyLimit(deps: HourlyLimitDeps): HourlyLimit {
  const { max, now } = deps;
  const taken = new Map<string, number[]>();
  return {
    take(person) {
      const at = now();
      const lately = (taken.get(person) ?? []).filter((time) => at - time < HOUR_MS);
      const isAllowed = lately.length < max;
      taken.set(person, isAllowed ? [...lately, at] : lately);
      return isAllowed;
    },
  };
}

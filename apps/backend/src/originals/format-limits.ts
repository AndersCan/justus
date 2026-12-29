import { createHourlyLimit } from "./hourly-limit.ts";

/** How many conversions one person can start on this phone in an hour. */
export const MAX_AN_HOUR = 60;
/** How many asks of one person can be open here: one being made and three waiting. */
export const MAX_OPEN_ASKS = 4;
/**
 * How many asks of one person are looked up here in an hour, as each lookup reads a whole list of photos. Far above
 * the conversions, so Download all of a large album gets as many JPEGs as without it.
 */
export const MAX_LOOKUPS_AN_HOUR = 1_200;

export interface FormatLimitsDeps {
  now(): number;
}

/** What one person may cost this phone. */
export interface FormatLimits {
  /** False when too many asks of this person are open. Else call `close` when it is answered. */
  open(person: string): boolean;
  close(person: string): void;
  /** Counts one lookup. False, counting nothing, when this person had `MAX_LOOKUPS_AN_HOUR` in the last hour. */
  lookUp(person: string): boolean;
  /** Counts one conversion. False, counting nothing, when this person had `MAX_AN_HOUR` in the last hour. */
  start(person: string): boolean;
}

export function createFormatLimits(deps: FormatLimitsDeps): FormatLimits {
  const openAsks = new Map<string, number>();
  const lookups = createHourlyLimit({ ...deps, max: MAX_LOOKUPS_AN_HOUR });
  const starts = createHourlyLimit({ ...deps, max: MAX_AN_HOUR });
  return {
    open(person) {
      const count = openAsks.get(person) ?? 0;
      if (count >= MAX_OPEN_ASKS) return false;
      openAsks.set(person, count + 1);
      return true;
    },
    close(person) {
      const left = (openAsks.get(person) ?? 0) - 1;
      if (left > 0) openAsks.set(person, left);
      else openAsks.delete(person);
    },
    lookUp: (person) => lookups.take(person),
    start: (person) => starts.take(person),
  };
}

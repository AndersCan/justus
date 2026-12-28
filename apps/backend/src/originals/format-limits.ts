/** How many conversions one person can start on this phone in an hour. */
export const MAX_AN_HOUR = 60;
/** How many asks of one person can be open here: one being made and three waiting. */
export const MAX_OPEN_ASKS = 4;

const HOUR_MS = 3_600_000;

export interface FormatLimitsDeps {
  now(): number;
}

/** What one person may cost this phone. */
export interface FormatLimits {
  /** False when too many asks of this person are open. Else call `close` when it is answered. */
  open(person: string): boolean;
  close(person: string): void;
  /** Counts one conversion. False, counting nothing, when this person had `MAX_AN_HOUR` in the last hour. */
  start(person: string): boolean;
}

export function createFormatLimits(deps: FormatLimitsDeps): FormatLimits {
  const openAsks = new Map<string, number>();
  const starts = new Map<string, number[]>();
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
    start(person) {
      const at = deps.now();
      const lately = (starts.get(person) ?? []).filter((start) => at - start < HOUR_MS);
      const isAllowed = lately.length < MAX_AN_HOUR;
      starts.set(person, isAllowed ? [...lately, at] : lately);
      return isAllowed;
    },
  };
}

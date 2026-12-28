/** What that phone knows of the album may have changed by then, or it answers again. */
export const NO_HOLDS_MS = 10 * 60_000;

export interface FormatNoesDeps {
  now(): number;
}

/** On which connection the phone was asked. */
export interface NoFrom {
  conn: number;
}

/** Phones not asked for ten minutes, or until they connect again: for one photo after a `no`, for any after no answer. */
export interface FormatNoes {
  add(pair: string, options: NoFrom): void;
  /** How long it still holds; 0 when the phone can be asked. */
  msLeft(pair: string, options: NoFrom): number;
  /** Ends it early. False when it did not hold. */
  remove(pair: string): boolean;
}

export function createFormatNoes(deps: FormatNoesDeps): FormatNoes {
  const { now } = deps;
  const noes = new Map<string, NoFrom & { until: number }>();
  return {
    add(pair, options: NoFrom) {
      for (const [other, { until }] of noes) if (until <= now()) noes.delete(other);
      noes.set(pair, { conn: options.conn, until: now() + NO_HOLDS_MS });
    },
    msLeft(pair, options: NoFrom) {
      const known = noes.get(pair);
      return known?.conn === options.conn ? Math.max(0, known.until - now()) : 0;
    },
    remove: (pair) => noes.delete(pair),
  };
}

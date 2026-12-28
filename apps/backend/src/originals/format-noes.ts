/** What that phone knows of the album may have changed by then. */
export const NO_HOLDS_MS = 10 * 60_000;

export interface FormatNoesDeps {
  now(): number;
}

/** Which phone a `no` came from, and on which connection. */
export interface NoFrom {
  conn: number;
}

/** The (maker, photo) pairs that said `no`, each for ten minutes or until that phone connects again. */
export interface FormatNoes {
  add(pair: string, options: NoFrom): void;
  /** How long it still holds; 0 when the phone can be asked. */
  msLeft(pair: string, options: NoFrom): number;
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
  };
}

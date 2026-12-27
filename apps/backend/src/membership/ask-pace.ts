/**
 * How often one asker may replace an ask a helper keeps. Each ask kept rewrites
 * the helper's file, so an asker that signs a new one every moment is held back.
 * The asker's phone sends its ask again later (see helper-messages.ts).
 */

/** In this time an asker may replace one ask. */
export const REPLACE_EVERY_MS = 60_000;

interface Taken {
  link: string;
  at: number;
  isReplacement: boolean;
}

/** A new ask, from whom, and through which link: the Admin and the code. */
export interface PacedAsk {
  asker: string;
  owner: string;
  code: string;
  now: number;
  /** An ask of theirs through the same link is kept now. */
  hasOne: boolean;
}

export interface AskPace {
  /** `ask` replaces another, and they replaced one a moment ago. One they took back just now counts as replaced. */
  isTooSoon(ask: PacedAsk): boolean;
  took(ask: PacedAsk): void;
}

export function createAskPace(): AskPace {
  /** By asker: what was taken lately. */
  const taken = new Map<string, Taken[]>();

  function lately(asker: string, options: { now: number }): Taken[] {
    const all = taken.get(asker) ?? [];
    return all.filter(({ at }) => Math.abs(options.now - at) < REPLACE_EVERY_MS);
  }

  function isReplacement(ask: PacedAsk): boolean {
    const link = `${ask.owner}:${ask.code}`;
    return ask.hasOne || lately(ask.asker, ask).some((each) => each.link === link);
  }

  return {
    isTooSoon(ask) {
      return isReplacement(ask) && lately(ask.asker, ask).some((each) => each.isReplacement);
    },
    took(ask) {
      const { asker, owner, code, now } = ask;
      const entry = { link: `${owner}:${code}`, at: now, isReplacement: isReplacement(ask) };
      taken.set(asker, [...lately(asker, ask), entry]);
      for (const other of taken.keys()) {
        if (lately(other, ask).length === 0) taken.delete(other);
      }
    },
  };
}

/** What a test says on the console, kept until it is known whether the test fails. */

const METHODS = ["debug", "log", "info", "warn", "error"] as const;
type Method = (typeof METHODS)[number];
type Print = (...said: unknown[]) => void;

/** The last ones count: they are the closest to the failure. */
export const MOST_KEPT_LINES = 2_000;

interface KeptLine {
  print: Print;
  said: unknown[];
}

export interface KeptConsole {
  /** Prints what was kept, the oldest first, and says how many lines before it are gone. */
  print(): void;
  forget(): void;
}

/** From now on the console keeps what it is told. A spy a test puts on it comes first, as before. */
export function keepConsole(console: Record<Method, Print>): KeptConsole {
  let kept: KeptLine[] = [];
  let gone = 0;
  const { log } = console;
  for (const method of METHODS) {
    const print = console[method].bind(console);
    console[method] = (...said) => {
      kept.push({ print, said });
      // In steps, or each line would move all the others.
      if (kept.length < 2 * MOST_KEPT_LINES) return;
      gone += kept.length - MOST_KEPT_LINES;
      kept = kept.slice(-MOST_KEPT_LINES);
    };
  }
  function forget(): void {
    kept = [];
    gone = 0;
  }
  return {
    print() {
      const last = kept.slice(-MOST_KEPT_LINES);
      const earlier = gone + kept.length - last.length;
      if (earlier > 0) log.call(console, `(${earlier} earlier lines are not shown)`);
      for (const { print, said } of last) print(...said);
      forget();
    },
    forget,
  };
}

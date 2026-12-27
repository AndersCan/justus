export interface TurnOptions {
  /** Before everything that waits, but after what runs now. */
  isFirst: boolean;
}

/** Runs pieces of work one after the other. */
export interface Turns {
  take<T>(work: () => Promise<T>, options: TurnOptions): Promise<T>;
}

export function createTurns(): Turns {
  const waiting: (() => Promise<void>)[] = [];
  let isRunning = false;

  async function runAll(): Promise<void> {
    if (isRunning) return;
    isRunning = true;
    for (let next = waiting.shift(); next !== undefined; next = waiting.shift()) await next();
    isRunning = false;
  }

  return {
    take(work, options: TurnOptions) {
      return new Promise((resolve, reject) => {
        function turn(): Promise<void> {
          return work().then(resolve, reject);
        }
        if (options.isFirst) waiting.unshift(turn);
        else waiting.push(turn);
        // Later, so that the caller has the promise before its work starts.
        void Promise.resolve().then(runAll);
      });
    },
  };
}

export interface OneAtATime {
  /** Once `givenUp` resolves, a run still in line no longer counts as waiting. */
  <T>(key: string, run: () => Promise<T>, givenUp?: Promise<unknown>): Promise<T>;
  /** True when work for `key` stands in line behind the work that runs now. */
  isWaitedFor(key: string): boolean;
}

/** Runs work for one key at a time, in the order it was asked for. Work for
 * other keys runs alongside. A run that fails does not stop the next one. With
 * `turnMs`, a run that takes longer keeps going but no longer holds back the next. */
export function oneAtATime(options: { turnMs?: number } = {}): OneAtATime {
  const { turnMs } = options;
  const running = new Map<string, Promise<void>>();
  const unfinished = new Map<string, number>();
  function takeTurn<T>(key: string, run: () => Promise<T>, givenUp?: Promise<unknown>): Promise<T> {
    unfinished.set(key, (unfinished.get(key) ?? 0) + 1);
    let isCounted = true;
    function uncount() {
      if (!isCounted) return;
      isCounted = false;
      const left = (unfinished.get(key) ?? 1) - 1;
      if (left > 0) unfinished.set(key, left);
      else unfinished.delete(key);
    }
    let hasStarted = false;
    void givenUp?.then(() => hasStarted || uncount());
    const before = running.get(key) ?? Promise.resolve();
    const result = before.then(() => {
      hasStarted = true;
      return run();
    });
    const ended = result.then(
      () => undefined,
      () => undefined,
    );
    const settled = turnMs === undefined ? ended : before.then(() => endsWithin(ended, turnMs));
    running.set(key, settled);
    void settled.then(() => {
      if (running.get(key) === settled) running.delete(key);
      uncount();
    });
    return result;
  }
  return Object.assign(takeTurn, {
    isWaitedFor: (key: string) => (unfinished.get(key) ?? 0) > 1,
  });
}

/** Resolves when `ended` does, or after `ms` if that comes first. */
async function endsWithin(ended: Promise<void>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const isOver = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  await Promise.race([ended, isOver]);
  clearTimeout(timer);
}

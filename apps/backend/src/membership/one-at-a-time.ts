/** Runs work for one key at a time, in the order it was asked for. Work for
 * other keys runs alongside. A run that fails does not stop the next one. With
 * `turnMs`, a run that takes longer keeps going but no longer holds back the next. */
export function oneAtATime(
  options: { turnMs?: number } = {},
): <T>(key: string, run: () => Promise<T>) => Promise<T> {
  const { turnMs } = options;
  const running = new Map<string, Promise<void>>();
  return (key, run) => {
    const before = running.get(key) ?? Promise.resolve();
    const result = before.then(run);
    const ended = result.then(
      () => undefined,
      () => undefined,
    );
    const settled = turnMs === undefined ? ended : before.then(() => endsWithin(ended, turnMs));
    running.set(key, settled);
    void settled.then(() => {
      if (running.get(key) === settled) running.delete(key);
    });
    return result;
  };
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

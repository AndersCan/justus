/** Page changes asked for while the browser is still taking a step through history wait here: landing, that step would undo them. */
export function createPageHold() {
  let waiting: (() => void)[] | undefined;

  function hold() {
    waiting ??= [];
  }

  function release() {
    const changes = waiting ?? [];
    waiting = undefined;
    for (const change of changes) {
      change();
    }
  }

  /** Runs `change` now, or in turn once the step has landed. */
  function whenFree(change: () => void) {
    if (waiting === undefined) {
      change();
      return;
    }
    waiting.push(change);
  }

  return { hold, release, whenFree };
}

export type PageHold = ReturnType<typeof createPageHold>;

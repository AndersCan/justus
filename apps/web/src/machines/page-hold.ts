const LONGEST_HOLD_MS = 5_000;

/** Page changes asked for while the browser is still taking a step through history wait here: landing, that step would undo them. */
export function createPageHold() {
  let waiting: (() => void)[] | undefined;
  let giveUp: ReturnType<typeof setTimeout> | undefined;

  /** A step the browser never reports must not keep the app on one page, so the hold ends by itself. */
  function hold() {
    waiting ??= [];
    clearTimeout(giveUp);
    giveUp = setTimeout(release, LONGEST_HOLD_MS);
  }

  function release() {
    clearTimeout(giveUp);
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

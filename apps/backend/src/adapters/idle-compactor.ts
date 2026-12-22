export interface IdleCompactorOptions {
  /** Rewrites the store without the deleted bytes. */
  compact: () => Promise<unknown>;
  /** Deleted bytes that make a compaction worth it. */
  minBytes: number;
  /** How long nothing may use the store before a compaction starts. */
  idleMs: number;
  /** Told after each run: how long it took, and the error when it failed. */
  onDone: (run: { ms: number; clearedBytes: number; error?: unknown }) => void;
}

export interface IdleCompactor {
  /** Counts bytes that were just deleted. */
  cleared(bytes: number): void;
  /** Something used the store: the wait for idle starts over. */
  used(): void;
  /** Stops waiting and resolves once a compaction under way has ended, so the store can close. */
  close(): Promise<void>;
}

/**
 * Deletes are counted, not compacted on the spot: a rewrite is costly and
 * should wait until the store has been quiet. Below minBytes no timer exists
 * at all, so small deletes never touch the store.
 */
export function createIdleCompactor(options: IdleCompactorOptions): IdleCompactor {
  let pending = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Set while a run is under way; a second run must never overlap it.
  let current: Promise<unknown> | undefined;
  let closed = false;

  function arm(): void {
    clearTimeout(timer);
    timer = setTimeout(fire, options.idleMs);
  }

  function fire(): void {
    timer = undefined;
    const bytes = pending;
    pending = 0;
    const started = Date.now();
    // The Promise wrapper turns a synchronous throw from compact into a rejection.
    current = new Promise<unknown>((resolve) => resolve(options.compact()))
      .then(
        () => {
          options.onDone({ ms: Date.now() - started, clearedBytes: bytes });
          // Armed only after the run, so bytes cleared during it wait their own idle period.
          const enoughPending = pending >= options.minBytes;
          if (!closed && enoughPending) arm();
        },
        (error: unknown) => {
          /**
           * No timer here: a failing store is not retried in a loop. The bytes
           * return so the next clear can trigger a run.
           */
          pending += bytes;
          options.onDone({ ms: Date.now() - started, clearedBytes: bytes, error });
        },
      )
      .finally(() => {
        current = undefined;
      });
  }

  return {
    cleared(bytes: number): void {
      pending += bytes;
      const running = current !== undefined;
      const belowThreshold = pending < options.minBytes;
      const armable = !closed && !running && !belowThreshold;
      if (armable) arm();
    },
    used(): void {
      if (closed || timer === undefined) return;
      arm();
    },
    close(): Promise<void> {
      closed = true;
      clearTimeout(timer);
      timer = undefined;
      return current ? current.then(() => undefined) : Promise.resolve();
    },
  };
}

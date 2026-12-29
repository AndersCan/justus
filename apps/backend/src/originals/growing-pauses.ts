import type { Clock } from "@mantaq/core";

const FIRST_PAUSE_MS = 30_000;
const LONGEST_PAUSE_MS = 10 * 60_000;

export interface GrowingPausesDeps {
  clock: Clock;
  onOver(key: string): void;
}

export interface PauseOptions {
  /** How long, when it is known. */
  ms?: number;
}

/** Waits before the same thing is tried again: 30 seconds, then twice as long each time, 10 minutes at most. */
export interface GrowingPauses {
  /** Starts a pause, unless one runs for this key. */
  start(key: string, options?: PauseOptions): void;
  isRunning(key: string): boolean;
  /** The next pause for this key is a short one again. */
  forget(key: string): void;
  close(): void;
}

export function createGrowingPauses(deps: GrowingPausesDeps): GrowingPauses {
  const { clock, onOver } = deps;
  const running = new Map<string, number>();
  const nextMs = new Map<string, number>();

  function stop(key: string): void {
    const timer = running.get(key);
    if (timer !== undefined) clock.clearTimeout(timer);
    running.delete(key);
  }

  return {
    start(key, options: PauseOptions = {}) {
      if (running.has(key)) return;
      const pauseMs = options.ms ?? nextMs.get(key) ?? FIRST_PAUSE_MS;
      nextMs.set(key, Math.min(pauseMs * 2, LONGEST_PAUSE_MS));
      const timer = clock.setTimeout(pauseMs, {
        cb: () => {
          running.delete(key);
          onOver(key);
        },
      });
      running.set(key, timer);
    },
    isRunning: (key) => running.has(key),
    forget(key) {
      stop(key);
      nextMs.delete(key);
    },
    close() {
      for (const key of [...running.keys()]) stop(key);
    },
  };
}

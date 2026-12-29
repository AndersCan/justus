import type { ShownComputerCode } from "@justus/core";

/** How often a window looks whether its code is over. */
const LOOK_AGAIN_MS = 5_000;

interface CodeEndOptions {
  signal: AbortSignal;
  /** Called once the time of the code is over. */
  isOver: () => void;
}

/** Looks at the clock again and again: one timer for the whole time stands still while the computer sleeps. */
export function watchCodeEnd(code: ShownComputerCode, options: CodeEndOptions): void {
  const { signal, isOver } = options;
  const timer = setInterval(() => {
    if (Date.now() >= code.endsAt) isOver();
  }, LOOK_AGAIN_MS);
  signal.addEventListener("abort", () => clearInterval(timer));
}

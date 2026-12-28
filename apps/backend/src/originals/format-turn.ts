import type { Clock } from "@mantaq/core";
import { MAKER_TIME_MS } from "./ask-for-format-machine.ts";

/** One phone's 150 seconds: making the file, sending it and the check together. */
export interface PhoneTurn {
  phone: string;
  isOver(): boolean;
  /** Ends it early: the phone went away, or another one is asked. */
  end(): void;
  /** Resolves when the time is up, or at `end`. */
  ended: Promise<void>;
}

export interface PhoneTurnOptions {
  clock: Clock;
}

export function startPhoneTurn(phone: string, options: PhoneTurnOptions): PhoneTurn {
  const { clock } = options;
  let isOver = false;
  let markEnded = (): void => {};
  const ended = new Promise<void>((resolve) => {
    markEnded = resolve;
  });
  function end(): void {
    isOver = true;
    clock.clearTimeout(timer);
    markEnded();
  }
  const timer = clock.setTimeout(MAKER_TIME_MS, { cb: end });
  return { phone, isOver: () => isOver, end, ended };
}

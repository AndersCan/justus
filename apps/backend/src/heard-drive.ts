/** Tells a drive that is empty from one that this device heard nothing of yet. */
import type { Drive } from "./ports/drive-store";

interface HeardOptions {
  timeoutMs: number;
}

/**
 * Somebody else's drive that was just opened is empty until a phone that has it says how long it is, and every
 * file on it seems missing. False when nobody said so in time.
 */
export function whenHeardOf(
  drive: Pick<Drive, "stats" | "onChange">,
  options: HeardOptions,
): Promise<boolean> {
  if (drive.stats().length > 0) return Promise.resolve(true);
  return new Promise((resolve) => {
    const stopHearing = drive.onChange(() => {
      if (drive.stats().length > 0) end(true);
    });
    const timer = setTimeout(() => end(false), options.timeoutMs);

    function end(isHeard: boolean): void {
      clearTimeout(timer);
      stopHearing();
      resolve(isHeard);
    }
  });
}

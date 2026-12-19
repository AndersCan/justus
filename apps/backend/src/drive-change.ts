import type { Drive } from "./ports/drive-store.ts";

export interface NextDriveChangeOptions {
  /** How long to wait for a write before resolving anyway. */
  fallbackMs: number;
}

/** Resolves on the drive's next local or replicated write, or after `fallbackMs` when none comes.
 * The subscription is dropped either way. */
export function nextDriveChange(
  drive: Pick<Drive, "onChange">,
  options: NextDriveChangeOptions,
): Promise<void> {
  return new Promise((resolve) => {
    let unsubscribe: (() => void) | undefined;
    function finish() {
      clearTimeout(timer);
      unsubscribe?.();
      resolve();
    }
    const timer = setTimeout(finish, options.fallbackMs);
    try {
      unsubscribe = drive.onChange(finish);
    } catch {
      // A closed drive cannot report changes: the fallback timer still resolves.
    }
  });
}

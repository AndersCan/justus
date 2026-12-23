import type { Drive } from "./ports/drive-store.ts";

export interface NextDriveChangeOptions {
  /** How long to wait for a write before resolving anyway. */
  fallbackMs: number;
  /** Holds a function that ends the wait at once, for as long as it lasts. */
  wakers: Set<() => void>;
}

/** Resolves on the drive's next local or replicated write, after `fallbackMs` when none comes,
 * or when its waker is called. The subscription is dropped each way. */
export function nextDriveChange(
  drive: Pick<Drive, "onChange">,
  options: NextDriveChangeOptions,
): Promise<void> {
  return new Promise((resolve) => {
    let unsubscribe: (() => void) | undefined;
    function finish() {
      clearTimeout(timer);
      options.wakers.delete(finish);
      unsubscribe?.();
      resolve();
    }
    const timer = setTimeout(finish, options.fallbackMs);
    options.wakers.add(finish);
    try {
      unsubscribe = drive.onChange(finish);
    } catch {
      // A closed drive cannot report changes: the fallback timer still resolves.
    }
  });
}

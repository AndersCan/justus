const ATTEMPTS = 20;
const PAUSE_MS = 100;

export interface RemoveWhenFreeOptions {
  wait(ms: number): Promise<void>;
}

/**
 * An ended worker lets go of its open file a moment after it was ended. Until then the browser
 * refuses to remove it.
 */
export async function removeWhenFree(
  remove: () => Promise<void>,
  options: RemoveWhenFreeOptions,
): Promise<void> {
  for (let attempt = 1; attempt < ATTEMPTS; attempt += 1) {
    try {
      await remove();
      return;
    } catch {
      await options.wait(PAUSE_MS);
    }
  }
  await remove();
}

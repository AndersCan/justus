export interface ScreenWakeOptions {
  /** Absent in browsers without it. */
  wakeLock: Pick<WakeLock, "request"> | undefined;
  page: Pick<Document, "visibilityState" | "addEventListener" | "removeEventListener">;
}

/** Keeps the screen on until the answered function is called. Best effort: it never throws. */
export function keepScreenAwake({ wakeLock, page }: ScreenWakeOptions): () => void {
  let held: WakeLockSentinel | undefined;
  let isOver = false;
  const take = async () => {
    const lock = await wakeLock?.request("screen").catch(() => undefined);
    if (isOver) {
      await lock?.release();
      return;
    }
    held = lock;
  };
  // The browser drops the lock when the page is hidden.
  const onVisible = () => {
    if (page.visibilityState === "visible") {
      void take();
    }
  };
  page.addEventListener("visibilitychange", onVisible);
  void take();
  return () => {
    isOver = true;
    page.removeEventListener("visibilitychange", onVisible);
    void held?.release();
  };
}

export interface ScreenWakeOptions {
  /** Absent in browsers without it. */
  wakeLock: Pick<WakeLock, "request"> | undefined;
  page: Pick<Document, "visibilityState" | "addEventListener" | "removeEventListener">;
}

/** Keeps the screen on until the answered function is called. Best effort: it never throws. */
export function keepScreenAwake({ wakeLock, page }: ScreenWakeOptions): () => void {
  let held: WakeLockSentinel | undefined;
  let isOver = false;
  let isAsking = false;
  const take = async () => {
    // Two locks at once: only the last one would be let go.
    if (isAsking) return;
    isAsking = true;
    const lock = await wakeLock?.request("screen").catch(() => undefined);
    isAsking = false;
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
  // Safari refuses it until somebody taps.
  const onTap = () => {
    if (held === undefined) void take();
  };
  page.addEventListener("visibilitychange", onVisible);
  page.addEventListener("click", onTap);
  void take();
  return () => {
    isOver = true;
    page.removeEventListener("visibilitychange", onVisible);
    page.removeEventListener("click", onTap);
    void held?.release();
  };
}

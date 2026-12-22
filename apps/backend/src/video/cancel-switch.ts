/** Stops one add. It can be used until the add is settled: a cancel is then too late, and says so. */
export interface CancelSwitch {
  isCancelled(): boolean;
  /** True when the add stops and leaves nothing behind; false when the video is already in the album. */
  cancel(): boolean;
  /** Called at the moment the add counts as done. False when it was cancelled first. */
  settle(): boolean;
  /** Resolves on cancel, so waiting can end early. Never resolves otherwise. */
  whenCancelled: Promise<void>;
}

export function createCancelSwitch(): CancelSwitch {
  let state: "open" | "cancelled" | "settled" = "open";
  let announce = () => {};
  const whenCancelled = new Promise<void>((resolve) => {
    announce = resolve;
  });
  return {
    whenCancelled,
    isCancelled: () => state === "cancelled",
    cancel() {
      if (state === "settled") {
        return false;
      }
      state = "cancelled";
      announce();
      return true;
    },
    settle() {
      if (state === "cancelled") {
        return false;
      }
      state = "settled";
      return true;
    },
  };
}

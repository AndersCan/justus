import type { ComputersSummary } from "@justus/core";

/**
 * Whether the screen stays on, as a phone stops an app once its screen goes dark:
 * - `isComputer` true -> false: a computer saves with its screen off
 * - no `owner`, one that `isShutOut`, or one with `willStartOver` -> false
 * - no `saving`, or its `isPhoneConnected` false, or its `isFull` -> false: nothing comes
 * - `photosLeft` and `albumsLeft` both 0 -> false
 * - any other -> true
 */
export function staysAwake(summary: ComputersSummary): boolean {
  void summary;
  throw new Error("skeleton-notimplemented");
}

export interface AwakeWhileSavingPorts {
  /** Keeps the screen on until the answered function is called. */
  keepScreenAwake(): () => void;
}

export interface AwakeWhileSaving {
  /** The computers were read. Called each second while their page shows, and with each change. */
  read(summary: ComputersSummary): void;
}

/**
 * Keeps the screen of an added phone on while it saves:
 * - the first read with {@link staysAwake} true -> `keepScreenAwake()` once; later ones with true -> nothing more
 * - a read with it false while awake -> the function that it answered is called once
 * - false while not awake -> nothing
 * - true again after that -> `keepScreenAwake()` again
 */
export function createAwakeWhileSaving(ports: AwakeWhileSavingPorts): AwakeWhileSaving {
  void ports;
  throw new Error("skeleton-notimplemented");
}

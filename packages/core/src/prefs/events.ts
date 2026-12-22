import { invokeEvent, type EventSpec } from "@ekrooh/bare/core";
import type { DevicePrefChange, DevicePrefValues } from "./types";

/** Local, never replicated: this phone's own choices. Both calls are fast file reads or writes. */
const PREFS_TIMEOUT_MS = 5_000;

export const prefsSpecs = {
  read: {
    pluginId: "justus.prefs",
    name: "prefs.read",
    args: {} as Record<string, never>,
    result: {} as { values: DevicePrefValues },
  },
  write: {
    pluginId: "justus.prefs",
    name: "prefs.write",
    args: {} as DevicePrefChange,
    result: {} as Record<string, never>,
  },
} as const satisfies Record<string, EventSpec<any, any>>;

export const prefsEvents = {
  read() {
    return invokeEvent(prefsSpecs.read, {}, null, PREFS_TIMEOUT_MS);
  },
  /** Saves one choice and leaves the others. */
  write(change: DevicePrefChange) {
    return invokeEvent(prefsSpecs.write, change, null, PREFS_TIMEOUT_MS);
  },
};

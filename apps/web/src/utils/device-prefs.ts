import {
  DEVICE_PREF_KEYS,
  type DevicePrefChange,
  type DevicePrefKey,
  type DevicePrefValues,
} from "@justus/core";

/**
 * This phone's own choices. The page reads them from `localStorage`, but the phone apps serve the
 * page from a new port on every launch, so there it starts out empty. The lasting copy is a file
 * the backend keeps: each change is sent to it, and an app start loads it before anything reads.
 */

type SaveDevicePref = (change: DevicePrefChange) => void;

interface LoadDevicePrefsOptions {
  /** The saved choices, or undefined when they could not be read. */
  read: () => Promise<DevicePrefValues | undefined>;
  storage: Pick<Storage, "getItem" | "setItem">;
  /** Longest wait for `read`; the app then starts with what `storage` holds. */
  waitMs: number;
  /** Told the saved choices when they come in after the app has started. */
  cameLate?: (saved: DevicePrefValues) => void;
}

let saveToPhone: SaveDevicePref | undefined;

function storageKey(key: DevicePrefKey): string {
  return `justus:${key}`;
}

/** Sets where changes are sent. Before this they stay in the page only. */
export function connectDevicePrefs(save: SaveDevicePref): void {
  saveToPhone = save;
}

/** Sends one change to the phone's file (best-effort: a failed save shows up as the old choice at the next start). */
export function keepOnPhone(change: DevicePrefChange): void {
  saveToPhone?.(change);
}

/**
 * On a computer that starts over: the page has the same storage after it, and would give the last person's
 * choices to the next. The file still has them, for when it does not start over after all.
 */
export function forgetPageChoices(storage: Pick<Storage, "removeItem">): void {
  for (const key of DEVICE_PREF_KEYS) storage.removeItem(storageKey(key));
}

/** Puts the phone's saved choices in `storage`. A choice only `storage` has is sent to the phone. */
export async function loadDevicePrefs(options: LoadDevicePrefsOptions): Promise<void> {
  const { storage, waitMs } = options;
  const tooSlow = new Promise<undefined>((resolve) => {
    setTimeout(() => resolve(undefined), waitMs);
  });
  const reading = options.read();
  const saved = await Promise.race([reading, tooSlow]);
  if (!saved) {
    void reading.then((late) => late && options.cameLate?.(late));
    return;
  }
  for (const key of DEVICE_PREF_KEYS) {
    const choice = saved[key];
    const inPage = storage.getItem(storageKey(key));
    if (choice !== undefined) storage.setItem(storageKey(key), choice);
    else if (inPage !== null) keepOnPhone({ key, value: inPage });
  }
}

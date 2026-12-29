import type { DevicePrefValues } from "@justus/core";
import { keepOnPhone } from "./device-prefs";

/** The calls of `Storage` that the list of held Nos needs. */
export type HeldStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;

interface HeldStoreOptions {
  key: "held-declines";
  storage: Pick<Storage, "getItem" | "setItem">;
}

const NONE = "[]";

/**
 * A list that outlives the app: the page's storage does not on a phone. Only a change is saved, as an
 * app start that could not read the phone's file in time must not empty it.
 * Not for deletes: one whose Undo was not saved in time would take a photo that somebody kept.
 */
export function heldStore(options: HeldStoreOptions): HeldStore {
  const { key, storage } = options;
  function save(name: string, value: string): void {
    if ((storage.getItem(name) ?? NONE) === value) return;
    storage.setItem(name, value);
    keepOnPhone({ key, value });
  }
  return {
    getItem: (name) => storage.getItem(name),
    setItem: save,
    removeItem: (name) => save(name, NONE),
  };
}

interface HeldCameLateOptions {
  storage: Pick<Storage, "getItem">;
}

/**
 * The phone's file was read after the page had started without its Nos, so their requests show again. The
 * person answers those now, and an old No must not be sent at a later start.
 */
export function heldCameLate(saved: DevicePrefValues, options: HeldCameLateOptions): void {
  const inFile = saved["held-declines"] ?? NONE;
  const inPage = options.storage.getItem("justus:held-declines") ?? NONE;
  if (inFile !== inPage) keepOnPhone({ key: "held-declines", value: inPage });
}

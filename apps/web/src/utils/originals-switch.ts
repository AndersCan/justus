import { keepOnPhone } from "./device-prefs";

const STORAGE_KEY = "justus:originals-albums";

/** Whether this phone offers Originals albums when an album is made. Off until switched on. */
export function readOriginalsSwitch(): boolean {
  try {
    if (typeof localStorage === "undefined") return false;
    return localStorage.getItem(STORAGE_KEY) === "on";
  } catch {
    return false;
  }
}

/** Keeps the choice (best-effort; no-op without storage). */
export function writeOriginalsSwitch(isOn: boolean): void {
  const value = isOn ? "on" : "off";
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(STORAGE_KEY, value);
  } catch {
    // Storage is unavailable in private mode; the phone's file still gets the choice.
  }
  keepOnPhone({ key: "originals-albums", value });
}

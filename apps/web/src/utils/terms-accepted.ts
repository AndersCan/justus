import { keepOnPhone } from "./device-prefs";

const STORAGE_KEY = "justus:terms-accepted";

/** Whether this phone has agreed to the terms. Existing phones have no key, so they see the terms once too. */
export function readTermsAccepted(): 1 | undefined {
  try {
    const value = typeof localStorage === "undefined" ? null : localStorage.getItem(STORAGE_KEY);
    return value === "1" ? 1 : undefined;
  } catch {
    return undefined;
  }
}

/** Persist the agreement (best-effort). Returns false when storage refused it. */
export function writeTermsAccepted(): boolean {
  try {
    if (typeof localStorage === "undefined") return false;
    localStorage.setItem(STORAGE_KEY, "1");
    keepOnPhone({ key: "terms-accepted", value: "1" });
    return localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

import { keepOnPhone } from "./device-prefs";

/** The person's sound choice for every video: `on` or `off`. Absent until they choose. */
export type VideoSound = "on" | "off";

const STORAGE_KEY = "justus:video-sound";

/** Read the saved sound choice. Undefined when the person has not chosen. */
export function readVideoSound(): VideoSound | undefined {
  try {
    if (typeof localStorage === "undefined") return undefined;
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved === "on" || saved === "off" ? saved : undefined;
  } catch {
    return undefined;
  }
}

/** Persist the sound choice (best-effort; no-op without storage). */
export function writeVideoSound(sound: VideoSound): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(STORAGE_KEY, sound);
  } catch {
    // storage unavailable (private mode / non-browser) — ignore
  }
  keepOnPhone({ key: "video-sound", value: sound });
}

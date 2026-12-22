/**
 * What this phone keeps for itself. Each is the web's `localStorage` key without `justus:`.
 * `adding-video` is no choice: it names the videos a kill of the app would lose now.
 */
export const DEVICE_PREF_KEYS = [
  "terms-accepted",
  "welcome-seen",
  "theme",
  "photo-sort",
  "gallery-density",
  "profile-picture",
  "adding-video",
] as const;

export type DevicePrefKey = (typeof DEVICE_PREF_KEYS)[number];

/** The saved choices. A key that was never set is missing. */
export type DevicePrefValues = Partial<Record<DevicePrefKey, string>>;

/** One choice to save. Going back to the default is saved too (theme `system`, an empty picture). */
export type DevicePrefChange = { key: DevicePrefKey; value: string };

/** Longest value kept. All values are read in one message, and a message header holds 65,535 bytes. */
export const DEVICE_PREF_MAX_LENGTH = 48 * 1024;

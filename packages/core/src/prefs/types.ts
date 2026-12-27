/** The choices this phone keeps for itself. Each is the web's `localStorage` key without `justus:`. */
export const DEVICE_PREF_KEYS = [
  "terms-accepted",
  "welcome-seen",
  "theme",
  "photo-sort",
  "gallery-density",
  "kid-mode",
  /** An invite link opened while Kid mode was on, kept until it is off. */
  "held-invite",
  /** `on`: new albums can hold originals, and Settings shows what Justus keeps. Off until switched on. */
  "originals-albums",
  /** The albums, by id with a space between, whose question before adding originals was answered with yes. */
  "originals-agreed",
] as const;

export type DevicePrefKey = (typeof DEVICE_PREF_KEYS)[number];

/** The saved choices. A key that was never set is missing. */
export type DevicePrefValues = Partial<Record<DevicePrefKey, string>>;

/** One choice to save. Going back to the default is saved too (theme `system`). */
export type DevicePrefChange = { key: DevicePrefKey; value: string };

/** Longest value kept. All values are read in one message, and a message header holds 65,535 bytes. */
export const DEVICE_PREF_MAX_LENGTH = 48 * 1024;

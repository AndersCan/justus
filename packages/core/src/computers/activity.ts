/** One thing a person's computer did, or several of the same kind in a row. `album` is its name; unset when it is gone from here. */
export type ActivityItem = { at: number; album?: string } & (
  | { kind: "saved"; count: number }
  /** `person` is unset when no list here names them. */
  | { kind: "sent"; bytes: number; person?: string }
  /** Somebody wanted to join while the phone of the computer's person was not connected. */
  | { kind: "asked"; person?: string }
);

/** What a person's computer did for them in the last 30 days, as it counted that itself. It tells nobody else. */
export type ComputerActivity = {
  isPhoneConnected: boolean;
  /** Photos and videos that are on this computer. Unset while that is not known. */
  photos?: number;
  /** Unset when the disk does not say. */
  freeBytes?: number;
  /** When it began to count (ms), when that is less than 30 days ago. */
  since?: number;
  saved: number;
  /** Bytes of photo and video files, by name in the order of most first; `others` counts the people no list here names. */
  sent: { bytes: number; people: readonly string[]; others: number };
  /** People who wanted to join while the phone was not connected. */
  asked: number;
  /** The newest first. */
  latest: readonly ActivityItem[];
};

import type { Files } from "../ports/files.ts";

/** One original of an album: `driveKey` is the drive of whoever added it. */
export interface ClearedRef {
  folderId: string;
  driveKey: string;
  id: string;
}

/** `asking`: other phones are being asked and the bytes must stay. `cleared`: a phone said yes, and the bytes may go. */
export type ClearedEntry = ClearedRef & { state: "asking" | "cleared" };

/** The originals this phone cleared or is clearing. Each change is on disk before the call returns. */
export interface ClearedList {
  /** True in either state: no note is written for it, and Download all leaves it out. */
  has(ref: ClearedRef): boolean;
  /** Puts them on the list as `asking`. */
  add(refs: readonly ClearedRef[]): void;
  /** Moves them to `cleared`. One not on the list is ignored. */
  confirm(refs: readonly ClearedRef[]): void;
  remove(ref: ClearedRef): void;
  /** Every entry, for the start: `asking` is undone (note back, off the list), `cleared` is finished. */
  owed(): ClearedEntry[];
  /** The store still has to give space back; tried again at every start until it does. */
  isCleanupOwed(): boolean;
  setCleanupOwed(isOwed: boolean): void;
}

export interface ClearedListDeps {
  fs: Files;
  /** Full path of `cleared.json`. */
  file: string;
}

/** Opens `cleared.json`. A damaged file reads as empty: then nothing is cleared and every photo counts as kept. */
export function createClearedList(_deps: ClearedListDeps): ClearedList {
  throw new Error("not built yet");
}

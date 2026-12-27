import type { InspectedPhoto, OriginalFacts } from "@justus/core";
import type { Drive } from "../ports/drive-store.ts";
import type { Files } from "../ports/files.ts";
import type { ClearedList, ClearedRef } from "./cleared-list.ts";

export interface StagedOriginal {
  path: string;
  name: string;
  /** The grid picture; missing when the phone could not open the photo. */
  thumb?: string;
  takenAt?: string;
}

/** A photo the album lists already, whoever added it. */
export interface ListedOriginal extends ClearedRef {
  addedAt: number;
  isMine: boolean;
}

export interface AddOriginalDeps {
  folderId: string;
  /** This phone's own drive in the album. */
  drive: Drive;
  fs: Files;
  /** Where originals are staged; a file from anywhere else is refused. */
  stagingFolder: string;
  cleared: ClearedList;
  inspect(path: string): Promise<InspectedPhoto>;
  /** sha256 of the whole file, 64 hex. */
  hashFile(path: string): Promise<string>;
  freeBytes(): number;
  listedAs(sha256: string): Promise<ListedOriginal | undefined>;
  /** A phone connected now has this original. */
  isHeldByConnected(ref: ClearedRef): boolean;
  /** Fetches a cleared original of this phone again. */
  fetchAgain(ref: ClearedRef): Promise<void>;
  /** Deletes an own entry and everything stored for it. */
  deleteEntry(ref: ClearedRef): Promise<void>;
  newId(): string;
  now(): number;
}

export type AddOriginalResult =
  | { kind: "added"; id: string; path: string; addedAt: number; facts: OriginalFacts }
  /** Nothing was stored: the album has the same bytes, or this phone fetches its cleared copy again. */
  | { kind: "alreadyHere"; ref: ClearedRef }
  | { kind: "refused"; why: "wrongFolder" | "notAPhoto" | "tooLarge" | "noSpace" | "writeFailed" };

/**
 * Stores one picked photo byte for byte.
 * Inspect, hash, look for the same sha256 in the album, check free space (the file and 64 MB), write
 * `/photos/<id><ext>` with `writeStream`, then this phone's own `/held/<id>`, then delete the staged files.
 * `ext` follows the first bytes, `.bin` for format "other". An own cleared photo picked again: fetched when a
 * connected phone holds it, else stored under a new id with the old date before the old entry goes. A path that
 * was written is never written again. On any failure nothing of the photo stays on the drive.
 */
export function addOriginal(
  _file: StagedOriginal,
  _deps: AddOriginalDeps,
): Promise<AddOriginalResult> {
  return Promise.reject(new Error("not built yet"));
}

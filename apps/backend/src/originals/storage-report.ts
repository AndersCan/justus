import type { AlbumKind, ClearProgress, HolderMark, StorageReport } from "@justus/core";
import type { ClearedList } from "./cleared-list.ts";

/** One file of an album, its bytes on this phone and, for an original held here, who else has it. */
export interface StoredFile {
  bytesHere: number;
  mark?: HolderMark;
}

export interface StoredAlbum {
  folderId: string;
  name: string;
  kind: AlbumKind;
  isArchived: boolean;
  files(): AsyncIterable<StoredFile>;
}

export interface StorageReportDeps {
  albums(): StoredAlbum[];
  totalBytes(): number;
  freeBytes(): number;
  cacheBytes(): number;
  clearing(): ClearProgress | undefined;
  cleared: ClearedList;
}

/** What Justus keeps on this phone: every album of either kind, archived ones too, largest first. Waits for no peer. */
export function readStorage(_deps: StorageReportDeps): Promise<StorageReport> {
  return Promise.reject(new Error("not built yet"));
}

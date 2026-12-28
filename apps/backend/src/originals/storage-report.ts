import type {
  AlbumKind,
  AlbumStorage,
  ClearProgress,
  HolderMark,
  MarkTotal,
  StorageReport,
} from "@justus/core";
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
  cleared: Pick<ClearedList, "isCleanupOwed">;
  /** As `DriveStore.isLocked`. */
  isLocked(): Promise<boolean>;
}

async function sumAlbum(album: StoredAlbum): Promise<AlbumStorage> {
  const { folderId, name, kind, isArchived } = album;
  const marks: Record<HolderMark, MarkTotal> = {
    elsewhere: { count: 0, bytes: 0 },
    notSeenLately: { count: 0, bytes: 0 },
    onlyHere: { count: 0, bytes: 0 },
  };
  let bytes = 0;
  for await (const file of album.files()) {
    bytes += file.bytesHere;
    if (file.mark === undefined) continue;
    marks[file.mark].count++;
    marks[file.mark].bytes += file.bytesHere;
  }
  return {
    folderId,
    name,
    kind,
    isArchived,
    bytes,
    ...(kind === "originals" ? { marks } : {}),
  };
}

/** What Justus keeps on this phone: every album of either kind, archived ones too, largest first. Waits for no peer. */
export async function readStorage(deps: StorageReportDeps): Promise<StorageReport> {
  const albums: AlbumStorage[] = [];
  for (const album of deps.albums()) albums.push(await sumAlbum(album));
  albums.sort((left, right) => right.bytes - left.bytes);
  const isLocked = await deps.isLocked();
  const clearing = deps.clearing();
  return {
    totalBytes: deps.totalBytes(),
    freeBytes: deps.freeBytes(),
    cacheBytes: deps.cacheBytes(),
    albums,
    ...(clearing === undefined ? {} : { clearing }),
    ...(deps.cleared.isCleanupOwed() ? { isSpaceOwed: true } : {}),
    ...(isLocked ? { needsRestart: true } : {}),
  };
}

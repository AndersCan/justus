import type { HolderMark } from "@justus/core";
import { DRIVE_PATH_PHOTOS, DRIVE_PATH_THUMBS } from "../photos/gallery.ts";
import type { Drive, DriveEntry } from "../ports/drive-store.ts";
import type { Files } from "../ports/files.ts";
import type { StoredFile } from "./storage-report.ts";

export interface AlbumFiles {
  /** Every drive of the album on this phone. */
  drives: Iterable<Pick<Drive, "bytesHere" | "list">>;
  /** Who else has each original on this phone, by photo id. Undefined for an album of smaller copies. */
  marks(): Promise<ReadonlyMap<string, HolderMark> | undefined>;
}

interface FolderOptions {
  folder: string;
}

/** What is on this phone of a folder's list, so that it waits for no peer. */
async function* entriesHere(
  drive: Pick<Drive, "list">,
  options: FolderOptions,
): AsyncIterable<DriveEntry> {
  try {
    yield* drive.list(options.folder, { wait: false, older: true });
  } catch {
    // Nothing of this list is on this phone yet, so none of its files are.
  }
}

/** The photos, videos and grid pictures of an album that take space on this phone. */
export async function* filesHere(album: AlbumFiles): AsyncIterable<StoredFile> {
  const marks = await album.marks();
  for (const drive of album.drives) {
    for (const dir of [DRIVE_PATH_PHOTOS, DRIVE_PATH_THUMBS]) {
      for await (const { path, metadata } of entriesHere(drive, { folder: dir })) {
        const bytesHere = await drive.bytesHere(path).catch(() => 0);
        if (bytesHere === 0) continue;
        const isOriginal = dir === DRIVE_PATH_PHOTOS && metadata.original !== undefined;
        const mark = isOriginal ? marks?.get(idIn(path)) : undefined;
        yield mark === undefined ? { bytesHere } : { bytesHere, mark };
      }
    }
  }
}

function idIn(path: string): string {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.indexOf(".");
  return dot < 0 ? name : name.slice(0, dot);
}

/** The size of all files under a folder of this phone. What cannot be read counts as nothing. */
export function sizeOfFolder(
  files: Pick<Files, "lstatSync" | "readdirSync">,
  options: FolderOptions,
): number {
  let bytes = 0;
  const folders = [options.folder];
  for (let folder = folders.pop(); folder !== undefined; folder = folders.pop()) {
    for (const name of namesIn(files, { folder })) {
      const path = `${folder}/${name}`;
      try {
        const stat = files.lstatSync(path);
        if (stat.isDirectory()) folders.push(path);
        else bytes += stat.size;
      } catch {
        // Deleted since the folder was read.
      }
    }
  }
  return bytes;
}

function namesIn(files: Pick<Files, "readdirSync">, options: FolderOptions): string[] {
  try {
    return files.readdirSync(options.folder).map(String);
  } catch {
    return [];
  }
}

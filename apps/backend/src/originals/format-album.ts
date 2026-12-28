import { parseOriginalFacts } from "@justus/core";
import { DRIVE_PATH_PHOTOS } from "../photos/gallery.ts";
import type { Drive, DriveEntry } from "../ports/drive-store.ts";
import type { PhotoAt } from "./made-files.ts";
import type { OriginalRef } from "./open-original.ts";

/** Somebody else who may add photos to the album. */
export interface AlbumAdder {
  identity: string;
  /** Their drive in this album, open here. */
  drive: Drive;
  /** Their phone says that it has this original. */
  holds(photoId: string): boolean;
}

/** An Originals album this phone is in, as it is now. */
export interface FormatAlbum {
  folderId: string;
  /** Discovery key of the album, the same on every phone. */
  discoveryKey: string;
  /** Every open drive with photos of the album, this phone's own included. */
  drives: readonly Drive[];
  ownDrive: Drive;
  /** Whether this phone may add photos. */
  mayAdd: boolean;
  /** Whether somebody gets this album's drives. "unsaid": the album's lists were not looked for yet. */
  standingOf(identity: string): "in" | "out" | "unsaid";
  adders(): AlbumAdder[];
  /** The photos the Admin took out of the album, as `<drive key>:<id>`. */
  takenOut(): Promise<ReadonlySet<string>>;
}

interface PhotoIn extends PhotoAt {
  drive: Drive;
}

/** What the drive lists, by photo id. Rejects when the list is not all here. */
async function listById(drive: Drive): Promise<Map<string, DriveEntry>> {
  // Nothing of it has arrived: an empty list says nothing.
  if (drive.stats().length === 0) throw new Error("the list of photos is not here");
  const entries = new Map<string, DriveEntry>();
  for await (const entry of drive.list(DRIVE_PATH_PHOTOS, { wait: false })) {
    const [id = ""] = entry.path.slice(DRIVE_PATH_PHOTOS.length + 1).split(".");
    entries.set(id, entry);
  }
  return entries;
}

/** An original that is in the album now, or undefined. Rejects when that could not be found out. */
export async function findOriginal(
  album: FormatAlbum,
  photo: PhotoIn,
): Promise<OriginalRef | undefined> {
  const { drive, driveKey, id } = photo;
  const takenOut = await album.takenOut();
  if (takenOut.has(`${driveKey}:${id}`)) return undefined;
  const entry = (await listById(drive)).get(id);
  const facts = parseOriginalFacts(entry?.metadata.original);
  if (entry === undefined || facts === undefined) return undefined;
  return { folderId: album.folderId, id, drive, path: entry.path, facts };
}

/**
 * Tells of one photo after the other whether it is known to have left the album, reading each list once. Not knowing
 * is never a yes.
 */
export function createDeletedLook(album: FormatAlbum): (photo: PhotoAt) => Promise<boolean> {
  const lists = new Map<string, Promise<ReadonlyMap<string, unknown> | undefined>>();
  let takenOut: Promise<ReadonlySet<string>> | undefined;

  function listOf(driveKey: string): Promise<ReadonlyMap<string, unknown> | undefined> {
    const drive = album.drives.find(({ key }) => key === driveKey);
    const list =
      lists.get(driveKey) ??
      (drive === undefined ? Promise.resolve(undefined) : listById(drive).catch(() => undefined));
    lists.set(driveKey, list);
    return list;
  }

  return async ({ driveKey, id }) => {
    takenOut ??= album.takenOut().catch(() => new Set<string>());
    if ((await takenOut).has(`${driveKey}:${id}`)) return true;
    const list = await listOf(driveKey);
    return list !== undefined && !list.has(id);
  };
}

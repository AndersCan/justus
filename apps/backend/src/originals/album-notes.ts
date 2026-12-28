import type { Drive } from "../ports/drive-store.ts";
import { type HeldReport, markHeld, unmarkFull } from "../photos/holders.ts";
import type { WriteNoteOptions } from "./holding.ts";

/** What the photo store keeps about who has the photos of an open album. */
export interface NotedAlbum {
  /** This phone's own drive in the album; another one after a move. */
  selfDrive: Drive;
  /** By drive key, this phone included. */
  held: Map<string, HeldReport>;
  /** The own drive whose notes were read into `held`. */
  ownHeldRead?: string | undefined;
  /** Ids of deleted photos: never noted again. */
  unheld: ReadonlySet<string>;
}

interface HeldPhoto {
  id: string;
  drive: string;
  isHeld: boolean;
}

export interface OwnNote extends WriteNoteOptions {
  id: string;
}

/** Changes what `held` says of one photo on this phone. */
function setHeld(album: NotedAlbum, options: HeldPhoto): void {
  const { id, drive, isHeld } = options;
  const now = album.held.get(drive);
  const ids = new Set(now?.kind === "reports" ? now.ids : []);
  if (isHeld) ids.add(id);
  else ids.delete(id);
  const previews = now?.kind === "reports" ? now.previews : new Set<string>();
  album.held.set(drive, { kind: "reports", ids, previews });
}

/** The photos this phone's own notes say it has; undefined until they were read. */
export function ownNotes(album: NotedAlbum): ReadonlySet<string> | undefined {
  const { key } = album.selfDrive;
  const own = album.held.get(key);
  return album.ownHeldRead === key && own?.kind === "reports" ? own.ids : undefined;
}

/** As `HoldingAlbum.writeNote`. A photo that was deleted gets none. */
export async function writeOwnNote(album: NotedAlbum, options: OwnNote): Promise<void> {
  const { id, isCleared } = options;
  const drive = album.selfDrive;
  function isRefused(): boolean {
    return album.unheld.has(id) || isCleared();
  }
  const [failed, isWritten] = await markHeld(drive, id, { isCleared: isRefused });
  if (failed) throw new Error(failed.message);
  if (isWritten) setHeld(album, { id, drive: drive.key, isHeld: true });
}

/** As `HoldingAlbum.withdrawNote`. */
export async function withdrawOwnNote(
  album: NotedAlbum,
  options: Pick<OwnNote, "id">,
): Promise<void> {
  const { id } = options;
  const drive = album.selfDrive;
  const [failed] = await unmarkFull(drive, id);
  if (failed) throw new Error(failed.message);
  setHeld(album, { id, drive: drive.key, isHeld: false });
}

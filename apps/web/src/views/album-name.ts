import { copy } from "../copy/copy";
import { foldersActor } from "../machines/folders-machine";

/** The name of an album on this phone, or "the album" when it is not listed. */
export function albumName(folderId?: string): string {
  const { folders } = foldersActor.snapshot().context;
  return folders.find((folder) => folder.id === folderId)?.name ?? copy("gallery.the_album");
}

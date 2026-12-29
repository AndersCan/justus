import type { FolderSummary } from "@justus/core";

/** Whether this album cannot be left yet: the lost phone can still say no. The backend refuses to leave it then as well. */
export function leaveHeld(album: Pick<FolderSummary, "leaveHeldUntil">, now = Date.now()): boolean {
  return album.leaveHeldUntil !== undefined && now < album.leaveHeldUntil;
}

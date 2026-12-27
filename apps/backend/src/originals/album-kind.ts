import type { AlbumKind } from "@justus/core";

/**
 * What an album holds, from the text of its `/folder.json`.
 * - undefined (the file has not arrived) or not JSON -> "unread"
 * - no `kind` -> "copies"; `kind: "originals"` -> "originals"; any other `kind` -> "newer"
 * The caller saves the first "copies" or "originals" it reads and ignores later changes.
 */
export function parseAlbumKind(_text: string | undefined): AlbumKind {
  throw new Error("not built yet");
}

import type { AlbumKind } from "@justus/core";

const KINDS: readonly unknown[] = ["copies", "originals", "newer", "unread"] satisfies AlbumKind[];

/** For a saved value. */
export function isAlbumKind(value: unknown): value is AlbumKind {
  return KINDS.includes(value);
}

/**
 * What an album holds, from the text of its `/folder.json`.
 * - undefined (the file has not arrived) or not JSON -> "unread"
 * - no `kind` -> "copies"; `kind: "originals"` -> "originals"; any other `kind` -> "newer"
 * The caller saves the first "copies" or "originals" it reads and ignores later changes.
 */
export function parseAlbumKind(text: string | undefined): AlbumKind {
  const folder = parseFolder(text);
  if (folder === undefined) return "unread";
  if (!("kind" in folder)) return "copies";
  return folder.kind === "originals" ? "originals" : "newer";
}

function parseFolder(text: string | undefined): object | undefined {
  if (text === undefined) return undefined;
  try {
    const parsed: unknown = JSON.parse(text);
    const isFolder = typeof parsed === "object" && parsed !== null && !Array.isArray(parsed);
    return isFolder ? parsed : undefined;
  } catch {
    return undefined;
  }
}

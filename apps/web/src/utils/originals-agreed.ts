import { keepOnPhone } from "./device-prefs";

const STORAGE_KEY = "justus:originals-agreed";
/** The oldest go first; that album then asks once more. */
const MAX_ALBUMS = 200;

function readAlbums(): string[] {
  try {
    if (typeof localStorage === "undefined") return [];
    const saved = localStorage.getItem(STORAGE_KEY) ?? "";
    return saved.split(" ").filter(Boolean);
  } catch {
    return [];
  }
}

/** Whether somebody on this phone has said yes to adding originals to the album. */
export function hasAgreedToOriginals(folderId: string): boolean {
  return readAlbums().includes(folderId);
}

/** Keeps the yes for the album (best-effort: without storage the next add asks again). */
export function keepOriginalsAgreed(folderId: string): void {
  const others = readAlbums().filter((id) => id !== folderId);
  const latest = [...others, folderId].slice(-MAX_ALBUMS);
  const albums = latest.join(" ");
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(STORAGE_KEY, albums);
  } catch {
    // Storage is unavailable in private mode; the phone's file still gets the choice.
  }
  keepOnPhone({ key: "originals-agreed", value: albums });
}

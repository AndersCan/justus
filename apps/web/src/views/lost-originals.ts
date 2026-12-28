import type { Photo } from "@justus/core";
import { copy } from "../copy/copy";
import { galleryActor, galleryViewModel } from "../machines/gallery-machine";
import { memberKeeps, onlyOnPhone } from "../utils/holders";
import { countItems, itemsText } from "../utils/items-text";
import { photosInScope } from "../utils/photo-scope";

/** What an Originals album loses with a person, said in every place where somebody can be removed. */

export interface PersonOut {
  /** Their key in the album. */
  key: string;
  name: string;
}

/** A name from another phone on one line: whitespace collapsed so it cannot add a line to a sheet. */
export function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** They added it and cleared it off their phone. It leaves the album with them, also where others have it. */
function isClearedByAdder(photo: Photo, { key }: PersonOut): boolean {
  if (photo.original === undefined || photo.member.key !== key) return false;
  const keeps = memberKeeps([photo], key);
  return keeps.kind === "known" && keeps.photos.length === 0;
}

/** The originals nobody can get once the person is out, one line per reason; none in an album of smaller copies. */
export function lostOriginalsLines(photos: readonly Photo[], person: PersonOut): string[] {
  const name = oneLine(person.name);
  const cleared = photos.filter((photo) => isClearedByAdder(photo, person));
  const only = onlyOnPhone(photos, person.key);
  const lines: string[] = [];
  if (cleared.length > 0) {
    const count = itemsText(countItems(cleared));
    lines.push(copy("originals.remove_gone_with_adder", { count, name, n: cleared.length }));
  }
  if (only.length > 0) {
    const count = itemsText(countItems(only));
    lines.push(copy("originals.remove_last_copies", { count, name, n: only.length }));
  }
  return lines;
}

/** The album's photos as last read. While the list is read again the last one still counts: an old warning is better than none. */
export function lastKnownPhotos(folderId: string): Photo[] {
  const { photos } = galleryViewModel(galleryActor.snapshot(), null);
  return photosInScope(photos, { kind: "album", id: folderId });
}

/** "The 2 photos Ben added leave this album on your phone now."; "" when they added none. */
export function addedLeavesLine(photos: readonly Photo[], person: PersonOut): string {
  const added = photos.filter(({ member }) => member?.key === person.key);
  if (added.length === 0) return "";
  const count = itemsText(countItems(added));
  const name = oneLine(person.name);
  return copy("album.remove_added_leave_now", { count, name, a: added.length });
}

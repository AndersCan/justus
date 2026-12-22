import type { DeletedPhoto, DeletedPhotos } from "@justus/core";
import { copy } from "../copy/copy";
import { countItems, itemsText } from "../utils/items-text";
import { toast } from "./toast";

/** `video` is set when the deleted item was a video. */
type DeletedItem = DeletedPhoto & { video?: boolean };

export type DeletedIn = DeletedPhotos & { folderId: string };

const MERGE_MS = 300;
const HOLD_MS = 8000;

/** The note for the albums' deleted photos: what happened, then that this phone no longer shows them. */
export function deletedNoteText(albums: readonly DeletedPhotos[]): string {
  const what = whatHappened(albums);
  if (what === "") return "";
  return `${what} ${afterText(albums)}`;
}

/** Whether the one deleted photo was on this phone; the plain line when that is not known or there are several. */
function afterText(albums: readonly DeletedPhotos[]): string {
  const only = albums.length === 1 ? albums[0]?.photos : undefined;
  const one = only?.length === 1 ? only[0] : undefined;
  const held = one?.held;
  if (held === true || (held === false && one?.preview === true))
    return copy("deleted_note.removed_from_your_phone");
  if (held === false) return copy("deleted_note.never_arrived");
  return copy("deleted_note.no_longer_shows");
}

function whatHappened(albums: readonly DeletedPhotos[]): string {
  const first = albums[0];
  if (first === undefined) return "";
  const deleted = itemsText(countItems(albums.flatMap((a): DeletedItem[] => a.photos)));
  if (albums.length > 1) return copy("deleted_note.were_deleted_albums", { items: deleted });
  const album = first.albumName;
  const [one] = first.photos;
  if (first.photos.length === 1 && one !== undefined) return oneText({ item: one, album });
  const by = first.photos[0]?.deletedBy;
  if (by !== undefined && first.photos.every((p) => p.deletedBy === by)) {
    return copy("deleted_note.deleted_several", { name: by, items: deleted, album });
  }
  return copy("deleted_note.were_deleted_several", { items: deleted, album });
}

interface OneDeleted {
  item: DeletedItem;
  album: string;
}

function oneText(one: OneDeleted): string {
  const { item, album } = one;
  if (item.video) {
    return oneVideoText(one);
  }
  const photo = item.name;
  if (item.deletedBy !== undefined) {
    const name = item.deletedBy;
    return item.mine
      ? copy("deleted_note.deleted_one_yours", { name, photo, album })
      : copy("deleted_note.deleted_one", { name, photo, album });
  }
  return item.mine
    ? copy("deleted_note.was_deleted_one_yours", { photo, album })
    : copy("deleted_note.was_deleted_one", { adder: item.adderName, photo, album });
}

function oneVideoText(one: OneDeleted): string {
  const { item, album } = one;
  const { name: video, deletedBy, adderName, mine } = item;
  if (deletedBy !== undefined) {
    return mine
      ? copy("deleted_note.deleted_one_yours_video", { name: deletedBy, video, album })
      : copy("deleted_note.deleted_one", { name: deletedBy, photo: video, album });
  }
  return mine
    ? copy("deleted_note.was_deleted_one_yours_video", { video, album })
    : copy("deleted_note.was_deleted_one_video", { adder: adderName, video, album });
}

let pending: DeletedIn[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;

function flush() {
  const albums = pending;
  pending = [];
  timer = undefined;
  toast(deletedNoteText(albums), { duration: HOLD_MS });
}

/** Handles deleted pushes. An object so tests can spy on it. Pushes within 300 ms make one toast. */
export const deletedNote = {
  add(change: DeletedIn): void {
    const into = pending.find((a) => a.folderId === change.folderId);
    if (into) into.photos = [...into.photos, ...change.photos];
    else pending = [...pending, { ...change, photos: [...change.photos] }];
    clearTimeout(timer);
    timer = setTimeout(flush, MERGE_MS);
  },
};

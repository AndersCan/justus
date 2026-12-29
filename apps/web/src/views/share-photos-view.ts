/** Connects sharing photos to the album page: the bar, the marks on the tiles and the taps. */
import { onOutput } from "@mantaq/sugar";
import { watch } from "@mantaq/lit";
import type { Photo } from "@justus/core";
import { galleryActor, shownPhotos } from "../machines/gallery-machine";
import { type AppPage, onPageChange } from "../machines/router-machine";
import { pickOf, sharePhotos, sharePhotosActor } from "../machines/share-photos/share-photos";
import {
  isSamePick,
  photosShared,
  type ShareTally,
} from "../machines/share-photos/share-photos-machine";
import {
  isPicked,
  pickBar,
  pickMark,
  sayHowSharingEnded,
  tileTap,
  type SharingNow,
} from "./share-photos-bar";

/** A page's buttons at the end of its top line. */
export const ALBUM_TOOLS = "ml-auto flex shrink-0 items-center gap-1";
const UNSEEN_TOOLS = "invisible ml-auto flex shrink-0 items-center gap-1";

type Snapshot = ReturnType<typeof sharePhotosActor.snapshot>;

function stepOf(name: string | undefined): SharingNow["step"] {
  return name === "pickingPhotos" || name === "preparingFiles" ? name : "notSharing";
}

function sharingIn(snapshot: Snapshot): SharingNow {
  const { folderId, kind, photos, names, failures } = snapshot.context;
  const tried = names.length + failures.length;
  return { step: stepOf(snapshot.path[0]), folderId, kind, photos, tried };
}

export function sharePhotosBar() {
  return watch(sharePhotosActor, (snapshot) => pickBar(sharingIn(snapshot)));
}

export function tileMark(photo: Photo) {
  return watch(sharePhotosActor, (snapshot) => pickMark(photo, { sharing: sharingIn(snapshot) }));
}

/** The value of a tile's `aria-pressed`: a screen reader reads the tile's name, never the mark in it. */
export function tilePressed(photo: Photo) {
  return watch(sharePhotosActor, (snapshot) => isPicked(photo, { sharing: sharingIn(snapshot) }));
}

/** A tap on a tile: picks or puts back while photos are picked, else opens the photo. */
export function tapTile(photo: Photo, options: { open: () => void }): void {
  const tap = tileTap(photo, { sharing: sharingIn(sharePhotosActor.snapshot()) });
  if (tap === "open") options.open();
  if (tap === "pick" || tap === "putBack") sharePhotos.toggle(photo);
}

onOutput(sharePhotosActor, (output) => {
  if (output.type !== photosShared.type) return;
  sayHowSharingEnded(output.payload as ShareTally);
  // The picks may be back, and a photo deleted while the files were made is not one of them.
  dropGonePicks();
});

/** The class of the album's top buttons: unseen while its photos are shared, with their room kept. */
export function albumToolsClass(folderId: string) {
  return watch(sharePhotosActor, (snapshot) => {
    const { step, folderId: shared } = sharingIn(snapshot);
    const isSharing = step !== "notSharing" && shared === folderId;
    return isSharing ? UNSEEN_TOOLS : ALBUM_TOOLS;
  });
}

interface AlbumOptions {
  folderId: string;
}

function isPageOf(page: AppPage | undefined, options: AlbumOptions): boolean {
  return page?.route === "photoAlbum" && page.params.id === options.folderId;
}

/** A picked photo that is deleted meanwhile is not shared. */
function dropGonePicks(): void {
  const sharing = sharingIn(sharePhotosActor.snapshot());
  if (sharing.step !== "pickingPhotos" || sharing.photos.length === 0) return;
  // Ids are unique only within an album.
  const shown = shownPhotos(galleryActor.snapshot().context);
  const inAlbum = shown.filter((p) => p.folderId === sharing.folderId);
  const there = inAlbum.map(pickOf);
  const gone = sharing.photos.filter((picked) => !there.some((p) => isSamePick(p, picked)));
  if (gone.length > 0) sharePhotos.gone(gone);
}

/** Sharing ends with the album page, where its bar is: no sheet opens later over another page. */
function watchSharingEnds(): void {
  onPageChange((page) => {
    const sharing = sharingIn(sharePhotosActor.snapshot());
    if (sharing.step === "notSharing" || isPageOf(page, sharing)) return;
    sharePhotos.cancel();
  });
  galleryActor.on("change", { fn: dropGonePicks });
}
watchSharingEnds();

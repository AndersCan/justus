/** Connects sharing photos to the album page: the bar, the marks on the tiles and the taps. */
import { onOutput } from "@mantaq/sugar";
import { watch } from "@mantaq/lit";
import type { Photo } from "@justus/core";
import { galleryActor, shownPhotos } from "../machines/gallery-machine";
import { type AppPage, onPageChange } from "../machines/router-machine";
import { sharePhotos, sharePhotosActor } from "../machines/share-photos/share-photos";
import { photosShared, type ShareTally } from "../machines/share-photos/share-photos-machine";
import {
  isPicked,
  pickBar,
  pickMark,
  sayHowSharingEnded,
  tileTap,
  type SharingNow,
} from "./share-photos-bar";

type Snapshot = ReturnType<typeof sharePhotosActor.snapshot>;

function stepOf(name: string | undefined): SharingNow["step"] {
  return name === "pickingPhotos" || name === "preparingFiles" ? name : "notSharing";
}

function sharingIn(snapshot: Snapshot): SharingNow {
  const { folderId, ids, names, failures } = snapshot.context;
  return { step: stepOf(snapshot.path[0]), folderId, ids, tried: names.length + failures.length };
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
  if (tap === "pick" || tap === "putBack") sharePhotos.toggle(photo.id);
}

onOutput(sharePhotosActor, (output) => {
  if (output.type === photosShared.type) sayHowSharingEnded(output.payload as ShareTally);
});

interface AlbumOptions {
  folderId: string;
}

function isPageOf(page: AppPage | undefined, options: AlbumOptions): boolean {
  return page?.route === "photoAlbum" && page.params.id === options.folderId;
}

/** Sharing ends with the album page, where its bar is: no sheet opens later over another page. */
function watchSharingEnds(): void {
  onPageChange((page) => {
    const sharing = sharingIn(sharePhotosActor.snapshot());
    if (sharing.step === "notSharing" || isPageOf(page, sharing)) return;
    sharePhotos.cancel();
  });
  // A picked photo that is deleted meanwhile is not shared.
  galleryActor.on("change", {
    fn: ({ context }) => {
      const sharing = sharingIn(sharePhotosActor.snapshot());
      if (sharing.step !== "pickingPhotos" || sharing.ids.length === 0) return;
      // Ids are unique only within an album.
      const inAlbum = shownPhotos(context).filter((p) => p.folderId === sharing.folderId);
      const there = new Set(inAlbum.map(({ id }) => id));
      const gone = sharing.ids.filter((id) => !there.has(id));
      if (gone.length > 0) sharePhotos.gone(gone);
    },
  });
}
watchSharingEnds();

/** Connects sharing photos to the album page: the bar, the marks on the tiles and the taps. */
import { onOutput } from "@mantaq/sugar";
import { watch } from "@mantaq/lit";
import { html, nothing, type TemplateResult } from "lit-html";
import type { Photo } from "@justus/core";
import { foldersActor } from "../machines/folders-machine";
import { galleryActor, photoKey, shownPhotos } from "../machines/gallery-machine";
import { lightboxActor } from "../machines/lightbox-machine";
import { type AppPage, onPageChange } from "../machines/router-machine";
import {
  albumOptionsOf,
  mayLeave,
  pickOf,
  sharePhotos,
  sharePhotosActor,
} from "../machines/share-photos/share-photos";
import {
  isSamePick,
  photosShared,
  type ShareTally,
} from "../machines/share-photos/share-photos-machine";
import {
  isPicked,
  NOT_HERE,
  pickBar,
  pickMark,
  sayHowSharingEnded,
  tileTap,
  viewerBar,
  type SharingNow,
} from "./share-photos-bar";
import { openFullPhoto } from "./full-photo";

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
  // Read each time: the person can be removed while they pick, or Sharing turned off for them.
  const album = foldersActor.snapshot().context.folders.find(({ id }) => id === folderId);
  const step = stepOf(snapshot.path[0]);
  return { ...albumOptionsOf(album), step, folderId, kind, photos, tried };
}

/** Whether the files are of a photo shared or saved from its own page, not of picks in the album. */
function isFromViewer(snapshot: Snapshot): boolean {
  return snapshot.path[0] === "preparingFiles" && !snapshot.context.fromPicks;
}

/** The bar of the album page. An open photo has {@link viewerInfo}. */
export function sharePhotosBar() {
  return watch(sharePhotosActor, (snapshot) =>
    isFromViewer(snapshot) ? nothing : pickBar(sharingIn(snapshot)),
  );
}

/**
 * An open photo's name and buttons. While the file of a shared or saved photo takes long, how far it is and Cancel
 * stand over them, with their room kept. That goes on over the next photo, whose buttons would do nothing until it ends.
 */
export function viewerInfo(info: TemplateResult): TemplateResult {
  const isShown = (snapshot: Snapshot) => isFromViewer(snapshot) && snapshot.context.isLong;
  const look = watch(sharePhotosActor, (snapshot) => (isShown(snapshot) ? "invisible" : ""));
  const bar = watch(sharePhotosActor, (snapshot) =>
    viewerBar(isShown(snapshot) ? sharingIn(snapshot) : undefined),
  );
  return html`<div class="relative">
    <div class=${look}>${info}</div>
    ${bar}
  </div>`;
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

/** The label over the open photo no longer says that the full photo is on its way, once no phone could give it. */
function tellOpenPhoto(tally: ShareTally): void {
  const { fromOwnPage, failures } = tally;
  if (fromOwnPage === undefined || failures.some(({ code }) => code !== NOT_HERE)) return;
  const { folderId, photos } = fromOwnPage;
  for (const { id } of photos) openFullPhoto.failed(photoKey({ id, folderId }));
}

onOutput(sharePhotosActor, (output) => {
  if (output.type !== photosShared.type) return;
  const tally = output.payload as ShareTally;
  sayHowSharingEnded(tally);
  tellOpenPhoto(tally);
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

/** A picked photo that is deleted meanwhile, or may not go out any more, is not shared. */
function dropGonePicks(): void {
  const sharing = sharingIn(sharePhotosActor.snapshot());
  if (sharing.step === "notSharing" || sharing.photos.length === 0) return;
  // Ids are unique only within an album.
  const shown = shownPhotos(galleryActor.snapshot().context);
  const inAlbum = shown.filter((p) => p.folderId === sharing.folderId);
  const there = inAlbum.filter((photo) => mayLeave(photo, sharing)).map(pickOf);
  const gone = sharing.photos.filter((picked) => !there.some((p) => isSamePick(p, picked)));
  // One that is deleted while the files are made is left out by itself.
  if (sharing.step === "pickingPhotos" && gone.length > 0) sharePhotos.gone(gone);
  const isKeptIn = inAlbum.some((photo) => gone.some((pick) => isSamePick(pick, pickOf(photo))));
  if (sharing.step === "preparingFiles" && sharing.isSharingOff && isKeptIn) sharePhotos.cancel();
}

/** Sharing ends with the page its Cancel is on, the album or the open photo: no sheet opens later over another page. */
function watchSharingEnds(): void {
  onPageChange((page) => {
    const sharing = sharingIn(sharePhotosActor.snapshot());
    if (sharing.step === "notSharing" || isPageOf(page, sharing)) return;
    sharePhotos.cancel();
  });
  lightboxActor.on("change", {
    fn: ({ context }) => {
      if (context.photo === undefined && isFromViewer(sharePhotosActor.snapshot()))
        sharePhotos.cancel();
    },
  });
  galleryActor.on("change", { fn: dropGonePicks });
  foldersActor.on("change", { fn: dropGonePicks });
}
watchSharingEnds();

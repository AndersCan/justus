import { foldersActor, foldersViewModel } from "../machines/folders-machine";
import { galleryActor, galleryViewModel } from "../machines/gallery-machine";
import { currentPage, onPageChange } from "../machines/router-machine";
import { seen, seenActor, seenReady } from "../machines/seen-machine";
import { photosInScope } from "../utils/photo-scope";
import { isRefusingChanges } from "../kid-mode/refusing";
import { flushLooked } from "./looked-at";

/** Leaving a page ends the visit: what was looked at stops being new. */
onPageChange(() => {
  flushLooked();
  seen.visitEnded();
});

/**
 * Albums with photos that this phone has no record of, or whose record is still starting, are listed
 * with their photos now, so a first list is saved as soon as a photo is on screen. `settled` says
 * whether the gallery and folders have finished loading.
 */
function listAlbums() {
  const seenSnap = seenActor.snapshot();
  if (seenReady(seenSnap) !== "ready") return;
  const gallerySnap = galleryActor.snapshot();
  const foldersSnap = foldersActor.snapshot();
  const settled =
    galleryViewModel(gallerySnap, null).settled && foldersViewModel(foldersSnap).settled;
  const { known, starting } = seenSnap.context;
  const albums: { albumId: string; photoIds: string[] }[] = [];
  for (const folder of foldersSnap.context.folders) {
    const hasRecord = known[folder.id] !== undefined;
    const isStarting = starting.includes(folder.id);
    if (hasRecord && !isStarting) continue;
    const photos = photosInScope(gallerySnap.context.photos, { kind: "album", id: folder.id });
    if (photos.length > 0) albums.push({ albumId: folder.id, photoIds: photos.map((p) => p.id) });
  }
  const endsStarts = settled && starting.length > 0;
  // A settled list with nothing to add still ends the starts.
  if (albums.length > 0 || endsStarts) seen.albumsListed(albums, { settled });
}

let opened: string | undefined;

/** The album page on screen saves its photos as known and is remembered as the last album, once per visit, after its photos are listed. What a child opens in Kid mode stays new. */
function markOpened() {
  const page = currentPage();
  if (page?.route !== "photoAlbum" || isRefusingChanges()) {
    opened = undefined;
    return;
  }
  const albumId = page.params.id;
  if (opened === albumId || seenReady(seenActor.snapshot()) !== "ready") return;
  const folder = foldersActor.snapshot().context.folders.find((x) => x.id === albumId);
  if (folder === undefined || folder.notice?.kind === "removed") return;
  const gallerySnap = galleryActor.snapshot();
  if (!galleryViewModel(gallerySnap, null).settled) return;
  opened = albumId;
  const photos = photosInScope(gallerySnap.context.photos, { kind: "album", id: albumId });
  seen.albumOpened(
    albumId,
    photos.map((p) => p.id),
  );
}

function onChange() {
  listAlbums();
  markOpened();
}

seenActor.on("change", { fn: onChange });
galleryActor.on("change", { fn: onChange });
foldersActor.on("change", { fn: onChange });
onPageChange(() => {
  opened = undefined;
  markOpened();
});

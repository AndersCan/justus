import { foldersActor, foldersViewModel } from "../machines/folders-machine";
import { galleryActor, galleryViewModel } from "../machines/gallery-machine";
import { currentPage, onPageChange } from "../machines/router-machine";
import { type AlbumPhotos, seen, seenActor, seenReady } from "../machines/seen-machine";
import { photosInScope } from "../utils/photo-scope";
import { isRefusingChanges } from "../kid-mode/refusing";
import { isOnlyLookedAt } from "../utils/only-looked-at";

function photosNowIn(albumId: string): AlbumPhotos {
  const { photos } = galleryActor.snapshot().context;
  const inAlbum = photosInScope(photos, { kind: "album", id: albumId });
  return { albumId, photoIds: inAlbum.map((photo) => photo.id) };
}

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
  const albums: AlbumPhotos[] = [];
  for (const folder of foldersSnap.context.folders) {
    const hasRecord = known[folder.id] !== undefined;
    const isStarting = starting.includes(folder.id);
    if (hasRecord && !isStarting) continue;
    const album = photosNowIn(folder.id);
    if (album.photoIds.length > 0) albums.push(album);
  }
  const endsStarts = settled && starting.length > 0;
  // A settled list with nothing to add still ends the starts.
  if (albums.length > 0 || endsStarts) seen.albumsListed(albums, { settled });
}

interface Opened {
  albumId: string;
  /** The photo list was not being read, so nothing more comes from a read this visit began in. */
  isSettled: boolean;
}

let opened: Opened | undefined;

/**
 * The album page on screen saves its photos as known and is remembered as the last album. Photos on
 * screen while the list is read again count at once, for the person may leave before that read ends;
 * what the read brings counts when it ends. After that, once per visit. What a child opens in Kid
 * mode stays new.
 */
function markOpened() {
  const page = currentPage();
  if (page?.route !== "photoAlbum" || isRefusingChanges()) {
    opened = undefined;
    return;
  }
  const albumId = page.params.id;
  if (seenReady(seenActor.snapshot()) !== "ready") return;
  const folder = foldersActor.snapshot().context.folders.find((x) => x.id === albumId);
  if (folder === undefined || isOnlyLookedAt(folder)) return;
  const isSettled = galleryViewModel(galleryActor.snapshot(), null).settled;
  const isCounted = opened?.albumId === albumId && (opened.isSettled || !isSettled);
  if (isCounted) return;
  const { photoIds } = photosNowIn(albumId);
  if (!isSettled && photoIds.length === 0) return;
  opened = { albumId, isSettled };
  seen.albumOpened(albumId, photoIds);
}

let lastPage = currentPage();

/**
 * Leaving a page ends the visit. What arrived in the album left counts as seen, but not when a child
 * leaves it in Kid mode. Asked on every change, so an album never opens before the last visit has ended.
 */
function endLastVisit() {
  const page = currentPage();
  if (page === lastPage) return;
  lastPage = page;
  const left = opened && !isRefusingChanges() ? photosNowIn(opened.albumId) : undefined;
  opened = undefined;
  seen.visitEnded(left);
}

function onChange() {
  endLastVisit();
  listAlbums();
  markOpened();
}

seenActor.on("change", { fn: onChange });
galleryActor.on("change", { fn: onChange });
foldersActor.on("change", { fn: onChange });
onPageChange(onChange);

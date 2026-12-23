import { html, type TemplateResult } from "lit-html";
import { ref } from "lit-html/directives/ref.js";
import { watch } from "@mantaq/lit";
import { onOutput } from "@mantaq/sugar";
import type { Photo } from "@justus/core";
import { copy, t } from "../copy/copy";
import { foldersActor, foldersViewModel } from "../machines/folders-machine";
import { friendlyError } from "../utils/friendly-error";
import { modalDialog } from "./modal-dialog";
import { albumsOf, shareSheetPanel, type ShareSheetView } from "./share-to-album";
import { startAlbum } from "./start-album";
import { toast } from "./toast";
import { copyPhotos, copyPhotosActor } from "../machines/copy-photos/copy-photos";
import { photosCopied, type CopyTally } from "../machines/copy-photos/copy-photos-machine";

const copyingModal = modalDialog();

interface AlbumOptions {
  folderId: string;
}

/** The photos of one album this phone added: the only ones that can be copied. */
export function ownPhotoIds(photos: readonly Photo[], options: AlbumOptions): string[] {
  const { folderId } = options;
  return photos.filter((photo) => photo.mine && photo.folderId === folderId).map(({ id }) => id);
}

export function sayWhatWasCopied(ended: CopyTally & { name: string }) {
  const { name: album, copied, alreadyThere, failed, message = "" } = ended;
  if (copied > 0) toast(copy("copy_photos.copied", { count: copied, album }));
  if (copied === 0 && alreadyThere > 0) toast(copy("copy_photos.already_there", { album }));
  if (failed === 0) return;
  toast(
    /small copy/.test(message)
      ? copy("copy_photos.add_it_again", { count: failed })
      : friendlyError(message),
  );
}

onOutput(copyPhotosActor, (output) => {
  if (output.type !== photosCopied.type) return;
  sayWhatWasCopied(output.payload as CopyTally & { name: string });
});

async function copyToNewAlbum() {
  const id = await startAlbum(copy("start_album.create_album"));
  const album = foldersViewModel(foldersActor.snapshot()).folders.find((f) => f.id === id);
  if (album) copyPhotos.to({ folderId: album.id, name: album.name });
}

interface ChooseAlbumOptions {
  count: number;
  fromFolderId: string;
}

function chooseAlbum(options: ChooseAlbumOptions) {
  const { count, fromFolderId } = options;
  return watch(foldersActor, (snapshot) => {
    const all = albumsOf(snapshot);
    const albums = Array.isArray(all) ? all.filter((album) => album.id !== fromFolderId) : all;
    const view: ShareSheetView = { count, albums, title: copy("copy_photos.title", { count }) };
    return shareSheetPanel(view, {
      add(folderId) {
        const album = Array.isArray(albums) ? albums.find((a) => a.id === folderId) : undefined;
        if (album) copyPhotos.to({ folderId, name: album.name });
      },
      create: () => void copyToNewAlbum(),
      notNow: copyPhotos.cancel,
    });
  });
}

interface CopyingOptions {
  /** The photo being copied now, from 1. */
  current: number;
  count: number;
  album: string;
}

function copying(options: CopyingOptions): TemplateResult {
  const { current, count, album } = options;
  const title = copy("copy_photos.copying_to", { album });
  return html`<dialog class="ui-sheet-dialog" aria-label=${title} ${ref(copyingModal)}>
    <div class="justus-sheet ui-sheet">
      <h3 class="break-words text-base font-semibold text-fg">${title}</h3>
      <p class="mt-3 text-sm text-muted" role="status">
        ${t("copy_photos.current_of_count", { current, count })}
      </p>
      <div class="mt-4 flex justify-end gap-2">
        <button class="ui-btn-ghost" type="button" data-dismiss @click=${copyPhotos.cancel}>
          ${t("copy_photos.stop")}
        </button>
      </div>
    </div>
  </dialog>`;
}

/** The sheet for copying your own photos to another album, rendered once in main.ts. */
export function copyPhotosSheet() {
  return watch(copyPhotosActor, (snapshot) => {
    const { ids, fromFolderId, copied, alreadyThere, failed } = snapshot.context;
    const count = ids.length;
    if (snapshot.path[0] === "choosingAlbumToCopyTo") return chooseAlbum({ count, fromFolderId });
    if (snapshot.path[0] !== "copyingPhotos") return null;
    const current = Math.min(copied + alreadyThere + failed + 1, count);
    const { name } = snapshot.payload as { name: string };
    return copying({ current, count, album: name });
  });
}

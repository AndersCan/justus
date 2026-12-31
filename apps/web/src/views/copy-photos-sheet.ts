import { html, type TemplateResult } from "lit-html";
import { ref } from "lit-html/directives/ref.js";
import { watch } from "@mantaq/lit";
import { onOutput } from "@mantaq/sugar";
import type { Photo } from "@justus/core";
import { copy, t } from "../copy/copy";
import { foldersActor, foldersViewModel } from "../machines/folders-machine";
import { friendlyError } from "../utils/friendly-error";
import { copyDetailsAction } from "./error-details";
import { itemsText, type ItemCount } from "../utils/items-text";
import { modalDialog } from "./modal-dialog";
import { watchComputerNames } from "./own-computers/album-on-computers";
import { albumsOf, shareSheetPanel } from "./share-to-album";
import { startAlbum } from "./start-album";
import { toast } from "./toast";
import { copyPhotos, copyPhotosActor } from "../machines/copy-photos/copy-photos";
import {
  lastCopyStillRuns,
  photosCopied,
  type CopyFailure,
  type CopyTally,
  type PhotosToCopy,
} from "../machines/copy-photos/copy-photos-machine";

const copyingModal = modalDialog();

interface AlbumOptions {
  folderId: string;
}

/** The photos and videos of one album this phone added, oldest first, so copies keep the album's order. Only these can be copied. */
export function ownPhotosToCopy(photos: readonly Photo[], options: AlbumOptions): PhotosToCopy {
  const { folderId } = options;
  const own = photos.filter((photo) => photo.mine && photo.folderId === folderId);
  own.sort((a, b) => a.addedAt - b.addedAt);
  return photosToCopy(own, { folderId });
}

/** What the copying needs to know of `photos`, which are all in one album. */
export function photosToCopy(photos: readonly Photo[], options: AlbumOptions): PhotosToCopy {
  const videos = photos.filter((photo) => photo.video !== undefined);
  return {
    fromFolderId: options.folderId,
    ids: photos.map(({ id }) => id),
    videoIds: videos.map(({ id }) => id),
  };
}

function sheetTitle(count: ItemCount): string {
  const { photos, videos } = count;
  return videos === 0
    ? copy("copy_photos.title", { count: photos })
    : copy("copy_photos.title_with_videos", { items: itemsText(count) });
}

function copiedText(count: ItemCount, options: { album: string }): string {
  const { album } = options;
  const { photos, videos } = count;
  return videos === 0
    ? copy("copy_photos.copied", { count: photos, album })
    : copy("copy_photos.copied_with_videos", { items: itemsText(count), album });
}

function addItAgainText(unprepared: readonly CopyFailure[]): string {
  const count = unprepared.length;
  const videos = unprepared.filter(({ isVideo }) => isVideo).length;
  return videos === 0
    ? copy("copy_photos.add_it_again", { count })
    : copy("copy_photos.add_it_again_with_videos", {
        items: itemsText({ photos: count - videos, videos }),
        count,
      });
}

export function sayWhatWasCopied(ended: CopyTally & { name: string }) {
  const { name: album, copied, copiedVideos, alreadyThere, videosThere, failures } = ended;
  if (copied > 0) {
    toast(copiedText({ photos: copied - copiedVideos, videos: copiedVideos }, { album }));
  }
  if (copied === 0 && alreadyThere > 0) {
    toast(
      videosThere > 0
        ? copy("copy_photos.already_there_videos", { album })
        : copy("copy_photos.already_there", { album }),
    );
  }
  const unprepared = failures.filter(({ message }) => /small copy/.test(message));
  const others = failures.filter(({ message }) => !/small copy/.test(message));
  if (unprepared.length > 0) toast(addItAgainText(unprepared));
  const notCopied = copy("error.couldn_t_add_that_photo");
  // One toast per reason: the first raw message stands for the others with the same reason.
  const rawByReason = new Map<string, string>();
  for (const { message } of others) {
    const reason = friendlyError(message, notCopied);
    if (!rawByReason.has(reason)) rawByReason.set(reason, message);
  }
  for (const [reason, raw] of rawByReason) toast(reason, { action: copyDetailsAction(raw) });
}

onOutput(copyPhotosActor, (output) => {
  if (output.type === lastCopyStillRuns.type) {
    const { name: album } = output.payload as { name: string };
    toast(copy("copy_photos.still_copying", { album }));
  }
  if (output.type !== photosCopied.type) return;
  sayWhatWasCopied(output.payload as CopyTally & { name: string });
});

async function copyToNewAlbum() {
  const id = await startAlbum(copy("start_album.create_album"));
  const album = foldersViewModel(foldersActor.snapshot()).folders.find((f) => f.id === id);
  if (album) copyPhotos.to({ folderId: album.id, name: album.name });
}

interface ChooseAlbumOptions {
  count: ItemCount;
  fromFolderId: string;
}

function chooseAlbum(options: ChooseAlbumOptions) {
  const { count, fromFolderId } = options;
  return watch(foldersActor, (snapshot) => {
    const all = albumsOf(snapshot);
    // What is copied is the smaller copy, so no album of originals takes it.
    const others = Array.isArray(all) ? all.filter(({ id }) => id !== fromFolderId) : [];
    const albums = Array.isArray(all) ? others.filter(({ kind }) => kind !== "originals") : all;
    const whyNone =
      others.length > 0 ? { whyNone: copy("copy_photos.only_to_smaller_copies") } : undefined;
    const actions = {
      add(folderId: string) {
        const album = Array.isArray(albums) ? albums.find((a) => a.id === folderId) : undefined;
        if (album) copyPhotos.to({ folderId, name: album.name });
      },
      create: () => void copyToNewAlbum(),
      notNow: copyPhotos.cancel,
    };
    const { photos } = count;
    return watchComputerNames((computers) =>
      shareSheetPanel(
        { count: photos, albums, title: sheetTitle(count), computers, ...whyNone },
        actions,
      ),
    );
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
        <button
          class="ui-btn-ghost"
          type="button"
          data-dismiss
          @click=${copyPhotos.cancel}
        >
          ${t("copy_photos.stop")}
        </button>
      </div>
    </div>
  </dialog>`;
}

/** The sheet for copying your own photos to another album, rendered once in main.ts. */
export function copyPhotosSheet() {
  return watch(copyPhotosActor, (snapshot) => {
    const { ids, videoIds, fromFolderId, copied, alreadyThere, failures, isStopping } =
      snapshot.context;
    const count = ids.length;
    if (snapshot.path[0] === "choosingAlbumToCopyTo") {
      const videos = videoIds.length;
      return chooseAlbum({ count: { photos: count - videos, videos }, fromFolderId });
    }
    // Stopped: what was written is still being erased, so the sheet goes now and the toast follows.
    if (snapshot.path[0] !== "copyingPhotos" || isStopping) return undefined;
    const current = Math.min(copied + alreadyThere + failures.length + 1, count);
    const { name } = snapshot.payload as { name: string };
    return copying({ current, count, album: name });
  });
}

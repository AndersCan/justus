import { listRow } from "#design/components/list-row.ts";
import { html, nothing, type TemplateResult } from "lit-html";
import { keyed } from "lit-html/directives/keyed.js";
import { ref } from "lit-html/directives/ref.js";
import { watch } from "@mantaq/lit";
import { type FolderSummary, MAX_PICK } from "@justus/core";
import { copy } from "../copy/copy";
import { foldersActor, foldersViewModel } from "../machines/folders-machine";
import {
  pickedPhotos,
  pickedPhotosActor,
  pickedPhotosViewOf,
} from "../machines/picked-photos-machine";
import { open } from "../machines/router-machine";
import {
  sharedPhotos,
  sharedPhotosActor,
  sharedPhotosViewOf,
} from "../machines/shared-photos-machine";
import { planAdd } from "../utils/add-photos";
import { roleLabel } from "./albums";
import { modalDialog } from "./modal-dialog";
import { addPicked, addSharedVideos, dropVideos, placeVideos, addableAlbum } from "./photo-picker";
import { startAlbum } from "./start-album";

/** The albums shared photos can go into: the same rule as Add photos, minus albums she was removed from. */
export function addableAlbums(folders: FolderSummary[]): FolderSummary[] {
  return folders.filter(
    (f) => f.notice?.kind !== "removed" && planAdd(f.id, folders, null).kind === "direct",
  );
}

export type ShareSheetView = {
  /** Photos. */
  count: number;
  videos?: number;
  /** The share had more files than the phone takes at once. */
  isCut?: boolean;
  /** "loading": the album list has not arrived; "failed": it could not be read. */
  albums: "loading" | "failed" | FolderSummary[];
};
export type ShareSheetActions = {
  add: (albumId: string) => void;
  create: () => void;
  notNow: () => void;
};

const sheetModal = modalDialog();

/** "Add 5 photos to", for photos, videos or both. */
function sheetTitle(v: ShareSheetView): string {
  const { count, videos = 0 } = v;
  if (videos === 0) return copy("share_to_album.add_photos_to", { count });
  if (count === 0) return copy("share_to_album.add_videos_to", { videos });
  return copy("share_to_album.add_photos_and_videos_to", { count, videos });
}

function rowLabel(view: ShareSheetView, folder: FolderSummary): string {
  return view.videos
    ? `${sheetTitle(view)} ${folder.name}`
    : copy("share_to_album.add_photos_to_album", { count: view.count, name: folder.name });
}

function albumRow(v: ShareSheetView, folder: FolderSummary, first: boolean, on: ShareSheetActions) {
  // `members` includes this phone.
  const others = folder.members - 1;
  const goesTo =
    others > 0
      ? copy("add_photos.goes_to_names", { names: String(others), n: others })
      : copy("holders.only_on_your_phone");
  const row = listRow({
    title: folder.name,
    subtitle: `${roleLabel(folder.role)} · ${goesTo}`,
    label: rowLabel(v, folder),
    onClick: () => on.add(folder.id),
    autofocus: first,
  });
  return html`<li>${row}</li>`;
}

function cutLine(): TemplateResult {
  return html`<p class="mt-1 text-sm text-muted">
    ${copy("share_to_album.only_first_taken", { count: MAX_PICK })}
  </p>`;
}

/** The sheet's panel, from plain values (tested in happy-dom). */
export function shareSheetPanel(v: ShareSheetView, on: ShareSheetActions): TemplateResult {
  const title = sheetTitle(v);
  const { albums } = v;
  const limitNote = v.isCut ? cutLine() : nothing;
  const noRows = Array.isArray(albums) && albums.length === 0;
  let body: unknown;
  if (albums === "loading") {
    body = html`<p class="mt-3 text-sm text-muted" role="status">${copy("gallery.loading")}</p>`;
  } else if (albums === "failed") {
    body = html`<p class="mt-3 text-sm text-muted">${copy("share_to_album.albums_not_read")}</p>`;
  } else if (noRows) {
    body = html`<p class="mt-1 text-sm text-muted">
      ${copy("share_to_album.no_album_you_can_add_to")}
    </p>`;
  } else {
    body = html`<ul class="mt-3 flex flex-col gap-2" aria-label=${title}>
      ${albums.map((f, i) => albumRow(v, f, i === 0, on))}
    </ul>`;
  }
  return html`<dialog class="ui-sheet-dialog" aria-label=${title} ${ref(sheetModal)}>
    <div class="justus-sheet ui-sheet">
      <h3 class="text-base font-semibold text-fg">${title}</h3>
      ${limitNote}
      ${body}
      <div class="mt-4 flex justify-end gap-2">
        <button
          class="ui-btn-ghost"
          type="button"
          data-dismiss
          @click=${on.notNow}
        >
          ${copy("share_to_album.not_now")}
        </button>
        ${
          noRows
            ? html`<button
                class="ui-btn-primary"
                type="button"
                autofocus
                @click=${() => on.create()}
              >
                ${copy("start_album.create_album")}
              </button>`
            : null
        }
      </div>
    </div>
  </dialog>`;
}

/** Every photo and video of every shown batch goes into the album; she lands in it to watch the add. */
export function addToAlbum(albumId: string) {
  const folderId = addableAlbum(albumId);
  if (!folderId) return;
  const { batches, videos } = sharedPhotosViewOf(sharedPhotosActor.snapshot());
  const sources = batches.flatMap((b) => b.photos).map((p) => ({ kind: "path" as const, ...p }));
  const hasPhotos = sources.length > 0;
  if (hasPhotos && !addPicked(folderId, sources, "shared")) return;
  sharedPhotos.addStarted(folderId, hasPhotos && videos > 0 ? 2 : 1);
  open("/albums/" + folderId);
  if (videos === 0) return;
  const batchIds = batches.map((b) => b.id);
  void addSharedVideos(folderId, { batchIds, count: videos }).then((taken) =>
    sharedPhotos.addEnded(taken ? 0 : videos),
  );
}

interface PickedCounts {
  count: number;
  videos: number;
}

function nextStep({ count, videos }: PickedCounts): string {
  return videos === 0
    ? copy("share_to_album.start_one_for_them", { count })
    : copy("share_to_album.start_one_for_your_pick");
}

export async function createAndAdd() {
  const id = await startAlbum(
    nextStep(sharedPhotosViewOf(sharedPhotosActor.snapshot())),
    copy("start_album.create_album"),
  );
  if (id) addToAlbum(id);
}

const actions: ShareSheetActions = {
  add: addToAlbum,
  create: () => void createAndAdd(),
  notNow: sharedPhotos.notNow,
};

function albumsOf(f: Parameters<typeof foldersViewModel>[0]): ShareSheetView["albums"] {
  const vm = foldersViewModel(f);
  return vm.state === "albumsNotLoaded" || vm.state === "loadingAlbums"
    ? "loading"
    : vm.state === "couldNotLoadAlbums" || vm.fatal
      ? "failed"
      : addableAlbums(vm.folders);
}

/** The live sheet: open while the sharedPhotos machine asks. */
export function sharedPhotosSheet(): unknown {
  return watch(sharedPhotosActor, (s) => {
    const v = sharedPhotosViewOf(s);
    if (!v.asking) return null;
    const { count, videos, isCut } = v;
    return watch(foldersActor, (f) =>
      shareSheetPanel({ count, videos, isCut, albums: albumsOf(f) }, actions),
    );
  });
}

/** Photos she picked on Photos go into the album she taps; she stays where she is. */
export function addPickedTo(albumId: string) {
  const folderId = addableAlbum(albumId);
  if (!folderId) return;
  const { photos, videos } = pickedPhotosActor.snapshot().context;
  // The photos go in first; the videos then wait for them.
  if (photos.length > 0 && !addPicked(folderId, photos, "library")) return;
  if (videos) placeVideos(folderId, videos);
  sheetModal();
  pickedPhotos.addStarted();
}

function pickedPhotosSheet(picked: PickedCounts): unknown {
  const { count, videos } = picked;
  const actions: ShareSheetActions = {
    add: addPickedTo,
    create: () =>
      void startAlbum(nextStep(picked), copy("start_album.create_album")).then(
        (id) => id && addPickedTo(id),
      ),
    notNow: () => {
      sheetModal();
      dropVideos(pickedPhotosActor.snapshot().context.videos);
      pickedPhotos.cancel();
    },
  };
  return watch(foldersActor, (f) =>
    shareSheetPanel({ count, videos, albums: albumsOf(f) }, actions),
  );
}

/** The one album sheet, rendered once in main.ts: photos she just picked first; photos shared from another app wait until it closes. */
export function albumSheet(): unknown {
  return watch(pickedPhotosActor, (p) => {
    const v = pickedPhotosViewOf(p);
    return v.asking ? keyed("picked", pickedPhotosSheet(v)) : keyed("shared", sharedPhotosSheet());
  });
}

import { listRow } from "#design/components/list-row.ts";
import { html, nothing, type TemplateResult } from "lit-html";
import { ref } from "lit-html/directives/ref.js";
import { watch } from "@mantaq/lit";
import { type FolderSummary, MAX_PICK, type SharedPhoto } from "@justus/core";
import { copy } from "../copy/copy";
import { foldersActor, foldersViewModel } from "../machines/folders-machine";
import { open } from "../machines/router-machine";
import {
  sharedPhotos,
  sharedPhotosActor,
  sharedPhotosViewOf,
} from "../machines/shared-photos-machine";
import type { AddSource } from "../machines/photo-add-machine";
import { planAdd } from "../utils/add-photos";
import { nameList } from "../utils/people";
import { roleLabel } from "./album-rows";
import { modalDialog } from "./modal-dialog";
import { watchComputerNames } from "./own-computers/album-on-computers";
import { agreeToAddOriginals, holdsOriginals } from "./originals";
import { addableAlbum, addPicked, addSharedVideos } from "./photo-picker";
import { startAlbum } from "./start-album";
import { isOnlyLookedAt } from "../utils/only-looked-at";

/** The albums photos can go into: the same rule as Add photos, minus albums she was removed from. */
export function addableAlbums(folders: FolderSummary[]): FolderSummary[] {
  return folders.filter(
    (f) => !isOnlyLookedAt(f) && planAdd(f.id, folders, null).kind === "direct",
  );
}

export type ShareSheetView = {
  /** Photos. */
  count: number;
  videos?: number;
  /** The share had more files than the phone takes at once. */
  isCut?: boolean;
  /** The heading, when it is not "Add 5 photos to". */
  title?: string;
  /** Said when there are no albums, instead of "No album you can add to". */
  whyNone?: string;
  /** "loading": the album list has not arrived; "failed": it could not be read. */
  albums: "loading" | "failed" | FolderSummary[];
  /** The names of the person's computers, which save every album. Unset until they are read. */
  computers?: readonly string[];
};
export type ShareSheetActions = {
  add: (albumId: string) => void;
  create: () => void;
  notNow: () => void;
};

const sheetModal = modalDialog();

/** "Add 5 photos to", for photos, videos or both. */
function sheetTitle(v: ShareSheetView): string {
  const { count, videos = 0, title } = v;
  if (title !== undefined) return title;
  if (videos === 0) return copy("share_to_album.add_photos_to", { count });
  if (count === 0) return copy("share_to_album.add_videos_to", { videos });
  return copy("share_to_album.add_photos_and_videos_to", { count, videos });
}

function rowLabel(view: ShareSheetView, folder: FolderSummary): string {
  return view.videos || view.title !== undefined
    ? `${sheetTitle(view)} ${folder.name}`
    : copy("share_to_album.add_photos_to_album", { count: view.count, name: folder.name });
}

/** Where photos in the album go; undefined while the person's computers are not known. */
function goesTo(folder: FolderSummary, options: Pick<ShareSheetView, "computers">) {
  const { computers } = options;
  // `members` includes this phone.
  const others = folder.members - 1;
  if (others > 0) return copy("add_photos.goes_to_names", { names: String(others), n: others });
  if (computers === undefined) return undefined;
  if (computers.length === 0) return copy("holders.only_on_your_phone");
  return copy("share_to_album.saves_to_computers", { list: nameList(computers) });
}

function albumRow(v: ShareSheetView, folder: FolderSummary, first: boolean, on: ShareSheetActions) {
  const place = goesTo(folder, v);
  const role = roleLabel(folder.role);
  const row = listRow({
    title: folder.name,
    subtitle: place === undefined ? role : `${role} · ${place}`,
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
  const { albums, whyNone = copy("share_to_album.no_album_you_can_add_to") } = v;
  const limitNote = v.isCut ? cutLine() : nothing;
  const noRows = Array.isArray(albums) && albums.length === 0;
  let body: unknown;
  if (albums === "loading") {
    body = html`<p class="mt-3 text-sm text-muted" role="status">${copy("gallery.loading")}</p>`;
  } else if (albums === "failed") {
    body = html`<p class="mt-3 text-sm text-muted">${copy("share_to_album.albums_not_read")}</p>`;
  } else if (noRows) {
    body = html`<p class="mt-1 text-sm text-muted">
      ${whyNone}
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
          ${copy("invite.not_now")}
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

function sharedNow() {
  const { batches, videos } = sharedPhotosViewOf(sharedPhotosActor.snapshot());
  return { batches, videos, photos: batches.flatMap((b) => b.photos) };
}

/** The file as the other app shared it, for an Originals album. `path` is that file itself when no copies came with it. */
function untouched(photo: SharedPhoto): AddSource {
  const { path, original = path, name, thumb, takenAt } = photo;
  return { kind: "path", path: original, name, thumb, takenAt, untouched: true };
}

/**
 * Every photo and video of every shown batch goes into the album; she lands in it to watch the add.
 * An Originals album first says who gets the photos; after a no the sheet is still open. Videos are never originals.
 */
export async function addToAlbum(albumId: string): Promise<void> {
  const folderId = addableAlbum(albumId);
  if (!folderId) return;
  const isOriginals = holdsOriginals(folderId);
  const mustAgree = isOriginals && sharedNow().photos.length > 0;
  if (mustAgree && !(await agreeToAddOriginals(folderId))) return;
  const { batches, videos, photos } = sharedNow();
  const sources = photos.map((photo): AddSource =>
    isOriginals ? untouched(photo) : { kind: "path", ...photo },
  );
  const hasPhotos = sources.length > 0;
  if (hasPhotos) addPicked(folderId, { sources, via: "shared" });
  sharedPhotos.addStarted(folderId, hasPhotos && videos > 0 ? 2 : 1);
  open("/albums/" + folderId);
  if (videos === 0) return;
  const batchIds = batches.map((b) => b.id);
  void addSharedVideos(folderId, { batchIds, count: videos }).then((taken) =>
    sharedPhotos.addEnded(taken ? 0 : videos),
  );
}

export async function createAndAdd() {
  const id = await startAlbum(copy("start_album.create_album"), { mayHoldOriginals: true });
  if (id) await addToAlbum(id);
}

const actions: ShareSheetActions = {
  add: (albumId) => void addToAlbum(albumId),
  create: () => void createAndAdd(),
  notNow: sharedPhotos.notNow,
};

/** The albums of a sheet, or why there are none yet. */
export function albumsOf(f: Parameters<typeof foldersViewModel>[0]): ShareSheetView["albums"] {
  const vm = foldersViewModel(f);
  return vm.state === "albumsNotLoaded" || vm.state === "loadingAlbums"
    ? "loading"
    : vm.state === "couldNotLoadAlbums" || vm.fatal
      ? "failed"
      : addableAlbums(vm.folders);
}

/** The live sheet, rendered once in main.ts: open while the sharedPhotos machine asks. */
export function sharedPhotosSheet(): unknown {
  return watch(sharedPhotosActor, (s) => {
    const v = sharedPhotosViewOf(s);
    if (!v.asking) return null;
    const { count, videos, isCut } = v;
    return watch(foldersActor, (f) =>
      watchComputerNames((computers) =>
        shareSheetPanel({ count, videos, isCut, albums: albumsOf(f), computers }, actions),
      ),
    );
  });
}

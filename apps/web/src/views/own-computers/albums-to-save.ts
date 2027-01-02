import type { FolderSummary } from "@justus/core";
import { watch } from "@mantaq/lit";
import { html, nothing, type TemplateResult } from "lit-html";
import { copy, t } from "../../copy/copy";
import { folders, foldersActor, foldersViewModel } from "../../machines/folders-machine";
import { inNativeShell } from "../photo-picker";
import { SWITCH_ROW, switchTrack } from "../switch-track";

type SavedAlbum = Pick<FolderSummary, "id" | "name" | "keepAll" | "keptForPerson" | "notice">;

/** The albums somebody can switch here: none the person is out of, and none that stays as it is until a day. */
export function albumsToSave<Album extends SavedAlbum>(albums: readonly Album[]): Album[] {
  return albums.filter(
    (album) => album.notice?.kind !== "removed" && album.keptForPerson?.endsAt === undefined,
  );
}

/**
 * On somebody's computer: which albums it saves, each with a switch. Nothing at all without albums. Switched on again
 * in a phone's app, an album waits for WiFi. The machine of the albums tells of a change that failed.
 */
export function albumsToSavePart(): TemplateResult {
  return html`${watch(foldersActor, (snapshot) => {
    const view = foldersViewModel(snapshot);
    const albums = [...albumsToSave(view.folders), ...albumsToSave(view.archived ?? [])];
    if (albums.length === 0) return nothing;
    return html`<section class="border-t border-line pt-4" data-albums-to-save>
      <h2 class="text-base font-semibold text-fg">${t("own_computers.albums_here")}</h2>
      ${albumsToSaveList(albums, { busy: view.busy })}
    </section>`;
  })}`;
}

interface AlbumsToSaveRowOptions {
  busy: boolean;
}

function albumsToSaveList(albums: SavedAlbum[], options: AlbumsToSaveRowOptions) {
  const rows = albums.map((album) => albumsToSaveRow(album, options));
  const all = albums.length > 1 ? albumsToSaveAllRow(albums, options) : nothing;
  return html`<ul role="list">${all}${rows}</ul>`;
}

/** Off in a phone's app means that it waits for WiFi. */
function albumsToSaveMobileData(isOn: boolean): boolean {
  return isOn && !inNativeShell();
}

/** On while every album is. A tap leaves the albums alone that are right already, with what was chosen for them. */
function albumsToSaveAllRow(albums: SavedAlbum[], options: AlbumsToSaveRowOptions) {
  const isOn = albums.every((album) => album.keepAll);
  const name = copy("own_computers.all_albums");
  function toggle() {
    const others = albums.filter((album) => Boolean(album.keepAll) === isOn);
    return folders.setKeepEach({
      folderIds: others.map(({ id }) => id),
      isOn: !isOn,
      mobileData: albumsToSaveMobileData(!isOn),
      name,
    });
  }
  return html`<li class="border-b border-line" data-all-albums>
    <button
      class=${SWITCH_ROW}
      type="button"
      role="switch"
      aria-checked=${String(isOn)}
      ?disabled=${options.busy}
      @click=${toggle}
    >
      <span>${name}</span>${switchTrack(isOn)}
    </button>
  </li>`;
}

/** One album's switch: on when it has `keepAll`; a tap saves the change through the albums machine. */
function albumsToSaveRow(album: SavedAlbum, options: AlbumsToSaveRowOptions) {
  const isOn = Boolean(album.keepAll);
  const mobileData = albumsToSaveMobileData(!isOn);
  function toggle() {
    return folders.setKeepAll({ folderId: album.id, isOn: !isOn, mobileData }, album.name);
  }
  return html`<li>
    <button
      class=${SWITCH_ROW}
      type="button"
      role="switch"
      data-album-switch=${album.id}
      aria-checked=${String(isOn)}
      ?disabled=${options.busy}
      @click=${toggle}
    >
      <span>${album.name}</span>${switchTrack(isOn)}
    </button>
  </li>`;
}

import type { FolderSummary } from "@justus/core";
import { watch } from "@mantaq/lit";
import { html, nothing, type TemplateResult } from "lit-html";
import { t } from "../../copy/copy";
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

function albumsToSaveList(albums: SavedAlbum[], options: AlbumsToSaveRowOptions) {
  const rows = albums.map((album) => albumsToSaveRow(album, options));
  return html`<ul role="list">${rows}</ul>`;
}

interface AlbumsToSaveRowOptions {
  busy: boolean;
}

/** One album's switch: on when it has `keepAll`; a tap saves the change through the albums machine. */
function albumsToSaveRow(album: SavedAlbum, options: AlbumsToSaveRowOptions) {
  const isOn = Boolean(album.keepAll);
  const mobileData = !isOn && !inNativeShell();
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

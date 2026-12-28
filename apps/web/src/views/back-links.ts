import { html, type TemplateResult } from "lit-html";
import { watch } from "@mantaq/lit";
import { t } from "../copy/copy";
import { foldersActor, foldersViewModel } from "../machines/folders-machine";
import { backTo, ownLink, pathFor } from "../machines/router-machine";

interface BackLinkOptions {
  text: TemplateResult;
}

/** A way out at the top of a page. It steps back when the person came from there, so Back does not reopen this page. */
function backLink(path: string, options: BackLinkOptions) {
  function goBack(event: MouseEvent) {
    if (!ownLink(event)) return;
    event.preventDefault();
    backTo(path);
  }
  return html`<a
    class="ui-focus inline-flex min-h-11 max-w-full items-center text-sm text-muted hover:text-fg"
    href=${path}
    data-back-link
    @click=${goBack}
    ><span class="truncate">${options.text}</span></a
  >`;
}

/** The way out of an album, at the top where the tabs are on the other pages. */
export function allAlbumsLink() {
  return backLink("/albums", { text: t("gallery.all_albums") });
}

/** From a page of Settings back to it. */
export function settingsLink() {
  return backLink(pathFor("settings"), { text: t("help.settings") });
}

/** From an album's People back to its photos. An album without a photos page, such as an archived one, leads to the albums. */
export function backToAlbum(id: string) {
  function link(snapshot: Parameters<typeof foldersViewModel>[0]) {
    const album = foldersViewModel(snapshot).folders.find((folder) => folder.id === id);
    if (album === undefined) return allAlbumsLink();
    return backLink(`/albums/${id}`, { text: t("album.back_to_album", { album: album.name }) });
  }
  return html`${watch(foldersActor, link)}`;
}

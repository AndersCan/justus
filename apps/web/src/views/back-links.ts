import { html, type TemplateResult } from "lit-html";
import { watch } from "@mantaq/lit";
import { t } from "../copy/copy";
import { foldersActor, foldersViewModel } from "../machines/folders-machine";
import { backTo, ownLink } from "../machines/router-machine";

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
    class="ui-focus -mb-4 inline-flex min-h-11 max-w-full items-center text-sm text-muted hover:text-fg"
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

interface BackToAlbumOptions {
  /** The album's name; undefined while this phone is not reading that album. */
  name: string | undefined;
}

/** From an album's People back to its photos. An archived album has no photos page, so from there it is the albums. */
export function backToAlbum(id: string, options: BackToAlbumOptions) {
  const { name } = options;
  function link(snapshot: Parameters<typeof foldersViewModel>[0]) {
    const isArchived = foldersViewModel(snapshot).archived.some((album) => album.id === id);
    const hasPage = name !== undefined && !isArchived;
    if (!hasPage) return allAlbumsLink();
    return backLink(`/albums/${id}`, { text: t("album.back_to_album", { album: name }) });
  }
  return html`${watch(foldersActor, link)}`;
}

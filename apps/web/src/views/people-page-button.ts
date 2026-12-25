import type { FolderSummary } from "@justus/core";
import { html, nothing } from "lit-html";
import { watch } from "@mantaq/lit";
import { t } from "../copy/copy";
import { folders, foldersActor, foldersViewModel } from "../machines/folders-machine";
import { people } from "../machines/people-machine";

type FoldersSnapshot = Parameters<typeof foldersViewModel>[0];

interface PeoplePageButtonOptions {
  /** Nobody else is in or waits, so inviting is the first thing to do. */
  isAlone: boolean;
}

/** The button beside the title: Restore for an archived album, else the Admin's Invite people. One element, so focus stays on it after Restore. */
export function peoplePageButton(folder: FolderSummary, options: PeoplePageButtonOptions) {
  const { id, name } = folder;
  const canInvite = folder.role === "creator" && folder.invite !== undefined;
  function restore() {
    folders.restore(id, name);
  }
  function button(snapshot: FoldersSnapshot) {
    const isArchived = foldersViewModel(snapshot).archived.some((album) => album.id === id);
    const hasButton = isArchived || canInvite;
    if (!hasButton) return nothing;
    const look = options.isAlone && !isArchived ? "ui-btn-primary" : "ui-btn-ghost";
    const press = isArchived ? restore : people.openInvite;
    const text = isArchived ? t("albums.restore_2") : t("invite.invite_people");
    return html`<button
      class="${look} whitespace-nowrap"
      type="button"
      ?data-invite-open=${!isArchived}
      aria-haspopup=${isArchived ? nothing : "dialog"}
      @click=${press}
    >
      ${text}
    </button>`;
  }
  return html`${watch(foldersActor, button)}`;
}

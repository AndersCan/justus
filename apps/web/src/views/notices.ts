import { html, nothing } from "lit-html";
import { repeat } from "lit-html/directives/repeat.js";
import type { AdminChange, DeletedAlbum, FolderSummary, SyncStatus } from "@justus/core";

import { folders } from "../machines/folders-machine";
import { copy, t } from "../copy/copy";
import { nameList } from "../utils/people";
/** The line under an album's title when it moved to a new key; none otherwise. */
export function albumNoticeText(notice: FolderSummary["notice"], albumName: string): string | null {
  if (!notice) return null;
  if (notice.kind === "removed") return copy("notices.you_re_no_longer_in", { albumName });
  if (notice.kind === "madeAdmin")
    return copy("notices.made_admin", {
      fromName: notice.fromName || copy("notices.the_admin_2"),
      album: albumName,
    });
  if (notice.kind === "newKey") return copy("notices.this_album_has_a_new");
  return copy("notices.this_album_has_a_new_2", {
    admin: notice.ownerName || copy("notices.the_admin"),
  });
}

/** Ben's line on an album he was just let into. */
export function joinedText(albumName: string): string {
  return copy("notices.now_in_album", { albumName });
}

/** Ben's line on Your albums after he left an album. */
export function youLeftText(albumName: string): string {
  return copy("notices.you_left", { albumName });
}

/** The line on Your albums about a deleted album: the Admin deleted it, or you did and phones still have it. */
export function deletedNoticeText(album: DeletedAlbum): string {
  if (album.stillToDrop) {
    const phones = album.stillToDrop.map((name) => {
      const shown = name || copy("people.unknown_device");
      return `${shown}'s`;
    });
    return copy("notices.still_to_drop", {
      list: nameList(phones),
      n: phones.length,
      name: album.name,
    });
  }
  return copy("notices.deleted_the_album_and_its", {
    admin: album.adminName || copy("notices.the_admin_2"),
    name: album.name,
  });
}

/** The lines shown on every page when what was saved was damaged, or a phone runs another Justus version. */
export function updateLines(
  status: Pick<SyncStatus, "updateNeeded" | "peersBehind" | "savedDamage"> | null,
): string[] {
  if (!status) return [];
  const lines: string[] = [];
  if (status.savedDamage === "restored") lines.push(copy("notices.saved_data_restored"));
  if (status.savedDamage === "lost") lines.push(copy("notices.saved_data_lost"));
  if (status.updateNeeded) lines.push(copy("notices.update_justus_to_keep_syncing"));
  for (const name of status.peersBehind)
    lines.push(copy("notices.needs_to_update_justus", { name }));
  return lines;
}

export function albumNotice(notice: FolderSummary["notice"], albumName: string) {
  const text = albumNoticeText(notice, albumName);
  if (!text) return null;
  return html`<p
    class="rounded-xl bg-subtle px-4 py-2.5 text-sm text-fg ring-1 ring-trust-amber/40"
    role="status"
  >
    ${text}
  </p>`;
}

/** One quiet line under the title, on the album the person was just let into. No box: it is not a notice that needs an answer. */
export function joinedNotice(albumName: string) {
  return html`<p class="text-sm text-muted" role="status">
    ${joinedText(albumName)}
  </p>`;
}

/** The store link for the update banner: only when this phone is the one that must update. */
export function updateStoreUrl(
  status: Pick<SyncStatus, "updateNeeded" | "peersBehind"> | null,
  storeUrl: string | undefined,
): string | undefined {
  return status?.updateNeeded === true ? storeUrl : undefined;
}

export function updateBanner(lines: string[], storeUrl?: string) {
  if (lines.length === 0) return null;
  const storeLink = storeUrl
    ? html`<a class="ui-link" href=${storeUrl}>${copy("invite.update_justus_button")}</a>`
    : nothing;
  return html`<div
    class="mb-4 space-y-1 rounded-xl bg-subtle px-4 py-2.5 text-sm text-fg ring-1 ring-trust-amber/40"
    role="status"
  >
    ${lines.map((line) => html`<p>${line}</p>`)}
    ${storeLink}
  </div>`;
}

/** One notice line with a Dismiss button, in the look of the album notices. */
export function noticeRow(
  key: string,
  text: string,
  albumName: string,
  disabled: boolean,
  run: () => void,
) {
  return html`<div
    data-motion-key=${key}
    class="flex items-center gap-3 rounded-xl bg-subtle px-4 py-2.5 ring-1 ring-trust-amber/40"
  >
    <p class="min-w-0 flex-1 text-sm break-words text-fg" role="status">${text}</p>
    <button
      class="ui-btn-ghost shrink-0"
      aria-label=${copy("albums.dismiss_notice_about", { name: albumName })}
      ?disabled=${disabled}
      @click=${run}
    >
      ${t("albums.dismiss")}
    </button>
  </div>`;
}

/** The Admin's line for one person who left an album. */
export function whoLeftText(name: string): string {
  return copy("notices.left_this_album", { name });
}

/** One notice for the album's people who left, one sentence per name and one Dismiss (it clears them all); none when nobody left. */
export function whoLeftNotice(folder: FolderSummary, disabled: boolean) {
  const names = folder.whoLeft ?? [];
  if (names.length === 0) return null;
  return noticeRow(
    "who-left:" + folder.id,
    names.map(whoLeftText).join(" "),
    folder.name,
    disabled,
    () => folders.dismissWhoLeft(folder.id, folder.name),
  );
}

/** The Admin's notice that no computer takes requests, since a phone was lost. It is about all their albums, so one is enough. */
export function noHelperNotice(all: readonly FolderSummary[], disabled: boolean) {
  const folder = all.find(({ hasNoHelper }) => hasNoHelper);
  if (folder === undefined) return null;
  return noticeRow(
    "no-helper",
    copy("computer.none_now"),
    folder.name,
    disabled,
    // Wanting none is a choice too.
    () => folders.chooseComputer({ identity: null, name: folder.name }),
  );
}

const LEFT_OUT_NAMES = 3;

/** The line for this phone's own photos that did not come back into the album with it. */
export function photosLeftOutText(names: readonly string[]): string {
  const shown = names.slice(0, LEFT_OUT_NAMES);
  const more = names.length - shown.length;
  const list = more > 0 ? [...shown, copy("notices.more_photos", { n: more })] : shown;
  return copy("notices.photos_left_out", { list: nameList(list), n: names.length });
}

/** One notice for the photos above, with its Dismiss; none when there are none. */
export function photosLeftOutNotice(folder: FolderSummary, disabled: boolean) {
  if (folder.photosLeftOut === undefined) return null;
  return noticeRow(
    "photos-left-out:" + folder.id,
    photosLeftOutText(folder.photosLeftOut),
    folder.name,
    disabled,
    () => folders.dismissWhoLeft(folder.id, folder.name),
  );
}

/** The line for the album's new Admin: who handed it to whom; "The Admin" stands in for a name this phone does not know. */
export function adminChangedText(change: AdminChange, album: string): string {
  return copy("notices.admin_changed", {
    fromName: change.fromName || copy("notices.the_admin_2"),
    album,
    name: change.toName || copy("notices.the_admin_2"),
  });
}

/** One notice for the Admin change: who handed the album to whom, with its own Dismiss; none when the Admin did not change. */
export function adminChangedNotice(folder: FolderSummary, disabled: boolean) {
  if (folder.adminChanged === undefined) return null;
  return noticeRow(
    "admin-changed:" + folder.id,
    adminChangedText(folder.adminChanged, folder.name),
    folder.name,
    disabled,
    () => folders.dismissAdminChanged(folder.id, folder.name),
  );
}

/** The line for one person who joined an album after this phone's owner. */
export function whoJoinedText(name: string): string {
  return copy("notices.joined_this_album", { name });
}

/** The same line where no album is open, so it names the album. */
function whoJoinedAlbumText(name: string, albumName: string): string {
  return copy("notices.joined_album_named", { name, albumName });
}

/** One notice for the people who joined the album, one sentence per name and one Dismiss (it clears them all); none when nobody joined. */
export function whoJoinedNotice(
  folder: FolderSummary,
  disabled: boolean,
  lineOf: (name: string, albumName: string) => string = whoJoinedText,
) {
  const names = folder.whoJoined ?? [];
  if (names.length === 0) return null;
  return noticeRow(
    "who-joined:" + folder.id,
    names.map((name) => lineOf(name, folder.name)).join(" "),
    folder.name,
    disabled,
    () => folders.dismissWhoJoined(folder.id, folder.name),
  );
}

/** Photos > All: one notice per album someone joined. */
export function whoJoinedNotices(all: readonly FolderSummary[], disabled: boolean) {
  return repeat(
    all,
    (folder) => folder.id,
    (folder) => whoJoinedNotice(folder, disabled, whoJoinedAlbumText),
  );
}

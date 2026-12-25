import { folders, foldersActor } from "../machines/folders-machine";
import { friendSheetOf, friends, friendsActor } from "../machines/friends-machine";
import { html, nothing, type TemplateResult } from "lit-html";
import { addFriend } from "../machines/sharing/add-friend";
import type { FolderSummary, FriendWords } from "@justus/core";
import { friendAlbums } from "../utils/friend-albums";
import { openAddFriend } from "./add-friend-sheet";
import { ref } from "lit-html/directives/ref.js";
import { watch } from "@mantaq/lit";
import { onOutput } from "@mantaq/sugar";
import { toast } from "./toast";
import { nameList } from "../utils/people";
import { modalDialog } from "./modal-dialog";
import { blocks, blocksActor, isBlocked } from "../machines/blocks-machine";
import { confirmAction } from "./confirm";
import { openReportSheet } from "./report-sheet";
import { syncActor } from "../machines/sync-machine";

import { copy, t } from "../copy/copy";
let opener: HTMLElement | null = null;
const friendModal = modalDialog(() => opener ?? undefined);

/** Remember the row that opened the sheet so focus can go back to it, and read the album list again. */
export function rememberFocus(el: HTMLElement) {
  opener = el;
  folders.refresh();
}

interface FriendTarget {
  identity: string;
  name: string;
}

/** Add a friend for this one friend and album, already ticked, in place of the friend sheet. */
function addTo(album: FolderSummary, friend: FriendTarget) {
  const button = opener;
  if (!button) return;
  closeSheet();
  openAddFriend(
    button,
    { folderId: album.id, albumName: album.name },
    { [friend.identity]: friend.name },
    [],
  );
  addFriend.toggleFriend(friend.identity);
}

function sharedRow(album: FolderSummary) {
  return html`<li class="py-1 [overflow-wrap:anywhere]">${album.name}</li>`;
}

function sharedList(shared: readonly FolderSummary[], friend: FriendTarget) {
  if (shared.length === 0) return nothing;
  const rows = shared.map(sharedRow);
  return html`<h4 class="ui-label mb-1">${t("friend_sheet.albums_you_share", { name: friend.name })}</h4>
    <ul class="text-sm text-fg" data-friend-shared>
      ${rows}
    </ul>`;
}

function addableRow(album: FolderSummary, friend: FriendTarget) {
  const label = copy("friend_sheet.add_to_album_label", {
    name: friend.name,
    albumName: album.name,
  });
  function add() {
    addTo(album, friend);
  }
  return html`<li>
    <button
      class="ui-btn-ghost w-full justify-start text-left [overflow-wrap:anywhere]"
      aria-label=${label}
      @click=${add}
    >
      ${album.name}
    </button>
  </li>`;
}

function addableList(addable: readonly FolderSummary[], friend: FriendTarget) {
  if (addable.length === 0) return nothing;
  const rows = addable.map((album) => addableRow(album, friend));
  return html`<h4 class="ui-label mt-3 mb-1">${t("friend_sheet.add_to_album", { name: friend.name })}</h4>
    <ul class="flex flex-col gap-2" data-friend-addable>
      ${rows}
    </ul>`;
}

function albumsBlock(friend: FriendTarget) {
  return watch(foldersActor, ({ context }) => {
    const { shared, addable } = friendAlbums({
      identity: friend.identity,
      folders: context.folders,
      archived: context.archived,
    });
    if (shared.length + addable.length === 0) return nothing;
    return html`<div class="mt-4 max-h-[40vh] overflow-y-auto" data-friend-albums>
      ${sharedList(shared, friend)} ${addableList(addable, friend)}
    </div>`;
  });
}

/** What the toast says once a friend is off the list and any albums were tried. */
interface FriendRemovedPayload {
  name: string;
  albums?: string[];
  failed?: string[];
}

export function friendRemovedText(payload: FriendRemovedPayload): string {
  const { name } = payload;
  const done = payload.albums ?? [];
  const failed = payload.failed ?? [];
  if (done.length === 0 && failed.length === 0) {
    return copy("friend_sheet.removed_from_friends", { name });
  }
  const base =
    done.length > 0
      ? copy("friend_sheet.removed_from_friends_and", { name, albums: nameList(done) })
      : `${copy("friend_sheet.removed_from_friends", { name })}.`;
  if (failed.length === 0) return base;
  return `${base} ${copy("friend_sheet.couldn_t_remove_from", { name, albums: nameList(failed) })}`;
}

onOutput(friendsActor, (e) => {
  const name = (e.payload as { name: string }).name;
  if (e.type === "FRIEND_SAVED") toast(copy("friend_sheet.saved_as_a_friend", { name }));
  if (e.type === "FRIEND_REMOVED") {
    toast(friendRemovedText(e.payload as FriendRemovedPayload));
  }
  if (e.type === "FRIEND_NOT_REMOVED") {
    toast(copy("friend_sheet.couldn_t_remove_try_again", { name }));
  }
});

onOutput(blocksActor, (e) => {
  const name = (e.payload as { name: string }).name;
  if (e.type === "PERSON_NOT_BLOCKED") toast(copy("blocks.couldn_t_block_try_again", { name }));
  if (e.type === "PERSON_NOT_UNBLOCKED") {
    toast(copy("blocks.couldn_t_unblock_try_again", { name }));
  }
});

/** Block asks first; Unblock acts at once. The block takes effect once the person confirms. */
async function toggleBlock(target: FriendTarget, blockedNow: boolean) {
  if (blockedNow) {
    blocks.unblock(target.identity);
    return;
  }
  const ok = await confirmAction({
    title: copy("friend_sheet.block_confirm_title", { name: target.name }),
    detail: copy("friend_sheet.block_confirm_detail"),
    confirmLabel: copy("friend_sheet.block"),
    tone: "danger",
  });
  if (ok) blocks.block(target.identity, target.name);
}

/** The Block or Unblock button for this person, following the blocked list. */
function blockControl(target: FriendTarget) {
  return watch(blocksActor, (snapshot) => {
    const blockedNow = isBlocked(snapshot, target.identity);
    return html`<div class="mt-3">
      <button
        class="ui-btn-ghost"
        type="button"
        data-friend-block
        @click=${() => toggleBlock(target, blockedNow)}
      >
        ${blockedNow ? t("friend_sheet.unblock") : t("friend_sheet.block")}
      </button>
    </div>`;
  });
}

/** The Report button, shown when this person is a member of the album this phone is in. */
function reportControl(target: FriendTarget) {
  return watch(syncActor, (sync) => {
    const status = sync.context.status;
    const member = status?.members.find((m) => m.identity === target.identity);
    if (!status || !member) return nothing;
    const folderId = status.folder.id;
    const driveKey = member.key;
    function report() {
      return openReportSheet({
        folderId,
        about: { driveKey },
        name: target.name,
        identity: target.identity,
      });
    }
    return html`<div class="mt-3">
      <button
        class="ui-btn-ghost"
        type="button"
        data-friend-report
        @click=${report}
      >
        ${copy("friend_sheet.report")}
      </button>
    </div>`;
  });
}

function closeSheet() {
  friends.close();
}

/** The sheet stays open between states, so autofocus has no say when the name field appears. */
function focusName(el?: Element) {
  if (!(el instanceof HTMLInputElement)) return;
  queueMicrotask(() => {
    el.focus();
    el.select();
  });
}

/** The person's six words, which their phone shows as its own, and yours for them to check; absent when they could not be worked out. */
function wordsBlock(name: string, words: FriendWords | undefined) {
  if (!words) return null;
  const unnamed = name.trim() === "" || name === copy("people.unknown_device");
  return html`<div class="mt-3">
    <p class="text-sm font-medium text-fg">
      ${unnamed ? t("friend_sheet.check_who_this_is") : t("friend_sheet.check_its_name", { name })}
    </p>
    <p class="mt-1 break-words text-lg font-semibold text-fg" data-friend-words>${words.theirs}</p>
    <p class="mt-1 text-xs text-muted">
      ${
        unnamed
          ? t("friend_sheet.same_words_on_their_phone")
          : t("friend_sheet.same_words_on_name", { name })
      }
    </p>
    <p class="mt-3 text-sm font-medium text-fg">${t("friend_sheet.your_words")}</p>
    <p class="mt-1 break-words text-lg font-semibold text-fg" data-own-words>${words.yours}</p>
  </div>`;
}

interface FriendSheetOptions {
  /** What this phone can do with the person in the album on screen; nothing outside an album. */
  albumPart?: (identity: string) => TemplateResult | typeof nothing;
}

export function friendSheetView(options: FriendSheetOptions = {}) {
  return watch(friendsActor, (snapshot) => {
    const sheet = friendSheetOf(snapshot);
    const names = snapshot.context.friends;
    if (
      (sheet.state !== "showingMember" &&
        sheet.state !== "namingFriend" &&
        sheet.state !== "savingFriend") ||
      !sheet.target
    ) {
      return null;
    }
    const target = sheet.target;
    const known = names[target.identity];
    const title = known ?? target.ownName;
    const busy = sheet.state === "savingFriend";
    let body;
    if (sheet.state === "showingMember") {
      const albums =
        known === undefined ? nothing : albumsBlock({ identity: target.identity, name: title });
      const albumPart = options.albumPart?.(target.identity) ?? nothing;
      body = html` ${albumPart} ${wordsBlock(title, target.words)}
        ${albums}
        ${blockControl({ identity: target.identity, name: title })}
        ${reportControl({ identity: target.identity, name: title })}
        <div class="mt-4 flex justify-end gap-2">
          <button class="ui-btn-ghost" data-dismiss @click=${closeSheet}>
            ${t("friend_sheet.close")}
          </button>
          ${
            known === undefined
              ? html`<button
                  class="ui-btn-primary"
                  data-friend-primary
                  autofocus
                  @click=${() => friends.add()}
                >
                  ${t("friend_sheet.add_to_friends")}
                </button>`
              : html`<button
                  class="ui-btn-primary"
                  data-friend-primary
                  autofocus
                  @click=${() => friends.rename()}
                >
                  ${t("friend_sheet.rename")}
                </button>`
          }
        </div>`;
    } else {
      body = html` ${wordsBlock(title, target.words)}
        <label class="mt-3 block text-sm font-medium text-fg" for="friend-name"
          >${t("friend_sheet.name")}</label
        >
        <input
          id="friend-name"
          data-friend-name
          autofocus
          ${ref(busy ? undefined : focusName)}
          class="ui-input mt-1 w-full"
          maxlength="40"
          placeholder=${copy("friend_sheet.their_name")}
          autocomplete="off"
          .value=${sheet.draft}
          ?disabled=${busy}
          @input=${(e: Event) => friends.type((e.target as HTMLInputElement).value)}
          @keydown=${(e: KeyboardEvent) => {
            if (e.key === "Enter") friends.save();
          }}
        />
        <p class="mt-1 text-xs text-muted" aria-live="polite">
          ${
            sheet.draft.trim() === ""
              ? copy("friend_sheet.type_a_name_to_save")
              : copy("friend_sheet.only_you_see_this_name")
          }
        </p>
        ${sheet.error ? html`<p class="mt-1 text-xs text-danger-fg" role="alert">${sheet.error}</p>` : null}
        <div class="mt-4 flex justify-end gap-2">
          <button
            class="ui-btn-ghost"
            data-dismiss
            ?disabled=${busy}
            @click=${closeSheet}
          >
            ${t("friend_sheet.cancel")}
          </button>
          <button
            class="ui-btn-primary"
            ?disabled=${!sheet.canSave || busy}
            @click=${() => friends.save()}
          >
            ${t("friend_sheet.save")}
          </button>
        </div>`;
    }
    return html`<dialog class="ui-sheet-dialog" aria-label=${title} ${ref(friendModal)}>
      <div class="justus-sheet ui-sheet">
        <h3 class="break-words text-base font-semibold text-fg">${title}</h3>
        ${body}
      </div>
    </dialog>`;
  });
}

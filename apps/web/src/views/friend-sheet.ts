import { gateway } from "../gateway";
import { folders, foldersActor } from "../machines/folders-machine";
import { friendSheetOf, friends, friendsActor } from "../machines/friends-machine";
import { html, nothing, type TemplateResult } from "lit-html";
import { addFriend } from "../machines/sharing/add-friend";
import type { FolderSummary, FriendWords } from "@justus/core";
import { type FriendAlbum, friendAlbums } from "../utils/friend-albums";
import { openAddFriend } from "./add-friend-sheet";
import { ref } from "lit-html/directives/ref.js";
import { watch } from "@mantaq/lit";
import { onOutput } from "@mantaq/sugar";
import { toast } from "./toast";
import { nameList } from "../utils/people";
import { modalDialog } from "./modal-dialog";
import { personBadge } from "./person-badge";
import { blocks, blocksActor, isBlocked } from "../machines/blocks-machine";
import { alertIfComputerUnreachable } from "./computer-alert";
import { confirmAction } from "./confirm";
import { openReportSheet } from "./report-sheet";
import { syncActor } from "../machines/sync-machine";

import { copy, t } from "../copy/copy";
let opener: HTMLElement | null = null;
const friendModal = modalDialog(() => opener ?? undefined);

/** Remember the row that opened the sheet so focus can go back to it, and read the albums and the blocked list again. */
export function rememberFocus(el: HTMLElement) {
  opener = el;
  folders.refresh();
  blocks.refresh();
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
  return watch(blocksActor, (snapshot) => {
    return friendAlbumLists(friend, { isBlockedNow: isBlocked(snapshot, friend.identity) });
  });
}

interface FriendAlbumListsOptions {
  isBlockedNow: boolean;
}

/** Somebody blocked is offered no album: they could not join it. */
function friendAlbumLists(friend: FriendTarget, options: FriendAlbumListsOptions) {
  return watch(foldersActor, ({ context }) => {
    const { shared, addable: theirs } = friendAlbums({
      identity: friend.identity,
      folders: context.folders,
      archived: context.archived,
    });
    const addable = options.isBlockedNow ? [] : theirs;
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
  takenOutOf?: FriendAlbum[];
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
    const removed = e.payload as FriendRemovedPayload;
    toast(friendRemovedText(removed));
    const albums = removed.takenOutOf ?? [];
    const keys = albums.flatMap((album) => album.keys);
    alertIfComputerUnreachable(
      albums.map(({ id }) => id),
      { removed: { name, keys } },
    );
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

/** The backend answers at once, except while its albums still open. The dialog waits no longer than a tap may. */
const LINK_HOLDERS_WAIT_MS = 1_000;

/** Who has this phone's friend link. Nobody when that is not known in time. */
async function linkHolders(): Promise<readonly string[]> {
  const tooSlow = new Promise<undefined>((resolve) => {
    setTimeout(() => resolve(undefined), LINK_HOLDERS_WAIT_MS);
  });
  const reading = gateway.friends.linkHolders().catch(() => undefined);
  const answer = await Promise.race([reading, tooSlow]);
  return answer?.[1]?.heldBy ?? [];
}

/** What a block does. It also ends this phone's friend link when the person has it. */
async function blockDetail(target: FriendTarget): Promise<string> {
  const detail = copy("friend_sheet.block_confirm_detail");
  if (!(await linkHolders()).includes(target.identity)) return detail;
  return `${detail}\n\n${copy("friend_sheet.block_ends_friend_link")}`;
}

let isAskingToBlock = false;

/** Block asks first; Unblock acts at once. The block takes effect once the person confirms. */
async function toggleBlock(target: FriendTarget, blockedNow: boolean) {
  if (blockedNow) {
    blocks.unblock(target.identity);
    return;
  }
  if (isAskingToBlock) return;
  isAskingToBlock = true;
  const detail = await blockDetail(target).finally(() => (isAskingToBlock = false));
  const ok = await confirmAction({
    title: copy("friend_sheet.block_confirm_title", { name: target.name }),
    detail,
    confirmLabel: copy("friend_sheet.block"),
    cancelLabel: copy("invite.cancel"),
    tone: "danger",
  });
  if (ok) blocks.block(target.identity, target.name);
}

/** One thing to do with the person: a full-width row. The list draws the lines between. */
export const SHEET_ROW =
  "ui-focus flex min-h-13 w-full items-center justify-between gap-4 border-0 bg-transparent py-3 text-left text-sm font-medium [overflow-wrap:anywhere] disabled:opacity-50";

/** The Block or Unblock row for this person, following the blocked list. */
function blockControl(target: FriendTarget) {
  return watch(blocksActor, (snapshot) => {
    const blockedNow = isBlocked(snapshot, target.identity);
    const tone = blockedNow ? "" : "text-danger-fg";
    const label = blockedNow ? t("settings_blocked.unblock") : t("friend_sheet.block");
    return html`<button
      class="${SHEET_ROW} ${tone}"
      type="button"
      data-friend-block
      @click=${() => toggleBlock(target, blockedNow)}
    >
      ${label}
    </button>`;
  });
}

/** The Report row, shown when this person is a member of the album this phone is in. */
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
    return html`<button
      class=${SHEET_ROW}
      type="button"
      data-friend-report
      @click=${report}
    >
      ${copy("friend_sheet.report")}
    </button>`;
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

interface WordsTarget {
  name: string;
  /** Absent when they could not be worked out. */
  words: FriendWords | undefined;
}

/** The person's ID, which their own phone shows in Settings. */
function wordsBlock(target: WordsTarget) {
  const { name, words } = target;
  if (!words) return null;
  return html`<div class="mt-3">
    <p class="text-sm font-medium text-fg">${wordsTitle(name)}</p>
    ${wordsText(name, { words })}
  </div>`;
}

/** The same words behind a row, so the sheet opens short. */
function wordsRow(target: WordsTarget) {
  const { name, words } = target;
  if (!words) return nothing;
  return html`<details class="group" data-friend-check>
    <summary class="${SHEET_ROW} cursor-pointer list-none">
      <span>${wordsTitle(name)}</span>
      <span class="text-muted transition group-open:rotate-90" aria-hidden="true">›</span>
    </summary>
    <div class="pb-4">${wordsText(name, { words })}</div>
  </details>`;
}

function isUnnamed(name: string) {
  return name.trim() === "" || name === copy("people.unknown_device");
}

function wordsTitle(name: string) {
  return isUnnamed(name)
    ? t("friend_sheet.check_who_this_is")
    : t("friend_sheet.check_its_name", { name });
}

interface WordsTextOptions {
  words: FriendWords;
}

function wordsText(name: string, options: WordsTextOptions) {
  const { words } = options;
  const unnamed = isUnnamed(name);
  const whose = unnamed ? t("friend_sheet.their_words") : t("friend_sheet.words_of", { name });
  return html`<p class="mt-1 text-sm font-medium text-fg [overflow-wrap:anywhere]">${whose}</p>
    <p class="mt-1 break-words text-lg font-semibold text-fg" data-friend-words>${words.theirs}</p>
    <p class="mt-1 text-sm text-fg [overflow-wrap:anywhere]">
      ${
        unnamed
          ? t("friend_sheet.same_words_on_their_phone")
          : t("friend_sheet.same_words_on_name", { name })
      }
    </p>`;
}

/** The name this person joined the album with, when the sheet's title is another one. */
function joinedAsLine(title: string, joinedAs: string | undefined) {
  if (!joinedAs || joinedAs === title) return nothing;
  return html`<p class="mt-1 text-sm text-muted [overflow-wrap:anywhere]" data-joined-as>
    ${t("friend_sheet.joined_as", { name: joinedAs })}
  </p>`;
}

/** What the album on screen adds to the sheet of one of its people. */
export interface AlbumPart {
  color?: number;
  memberKey: string;
  /** What they may do in the album; nothing when the rows already say it. */
  role: TemplateResult | typeof nothing;
  /** Rows for what this phone can change; nothing when it can change nothing. */
  adding: TemplateResult | typeof nothing;
  /** The Admin's switch for saving and sharing what others added; nothing for everyone else. */
  sharing: TemplateResult | typeof nothing;
  /** The Admin's switch for the computer that takes requests, with its line; nothing for everyone else. */
  computer: TemplateResult | typeof nothing;
  remove: TemplateResult | typeof nothing;
}

/** What the Peers page adds to the sheet of a saved friend. */
export interface PeersPart {
  /** Above the rows: how this phone reaches them, or that they need the friend link; nothing for neither. */
  connection: TemplateResult | typeof nothing;
  /** The row that removes them from the friends, after a question. */
  remove: TemplateResult;
}

interface FriendSheetOptions {
  /** Undefined outside an album, and for someone who is not in it. */
  albumPart?: (identity: string) => AlbumPart | undefined;
  /** Set on the Peers page only; `met` is what the phone finds without an album, undefined until read. */
  peersPart?: (friend: FriendTarget, options: { met: readonly string[] | undefined }) => PeersPart;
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
    const albumPart = options.albumPart?.(target.identity);
    const peers =
      sheet.state === "showingMember"
        ? options.peersPart?.(
            { identity: target.identity, name: title },
            { met: snapshot.context.met },
          )
        : undefined;
    const badge = personBadge({
      name: title,
      identity: target.identity,
      memberKey: albumPart?.memberKey,
      color: albumPart?.color,
    });
    let body;
    if (sheet.state === "showingMember") {
      const friend = { identity: target.identity, name: title };
      const isFriend = known !== undefined;
      const albums = isFriend ? albumsBlock(friend) : nothing;
      const primary = isFriend ? t("friend_sheet.rename") : t("friend_sheet.add_to_friends");
      const openName = isFriend ? () => friends.rename() : () => friends.add();
      body = html`<div class="mt-3 divide-y divide-line border-y border-line">
          ${albumPart?.adding} ${albumPart?.sharing} ${albumPart?.computer}
          ${wordsRow({ name: title, words: target.words })}
          <button
            class=${SHEET_ROW}
            type="button"
            data-friend-primary
            autofocus
            @click=${openName}
          >
            ${primary}
          </button>
          ${albumPart?.remove} ${peers?.remove} ${reportControl(friend)} ${blockControl(friend)}
        </div>
        ${albums}
        <div class="mt-4 flex justify-end">
          <button class="ui-btn-ghost" data-dismiss @click=${closeSheet}>
            ${t("invite.close")}
          </button>
        </div>`;
    } else {
      body = html` ${wordsBlock({ name: title, words: target.words })}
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
            ${t("invite.cancel")}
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
        <div class="flex items-center gap-3">
          ${badge}
          <div class="min-w-0 flex-1">
            <h3 class="break-words text-base font-semibold text-fg">${title}</h3>
            ${albumPart?.role}
            ${sheet.state === "showingMember" ? joinedAsLine(title, target.joinedAs) : nothing}
          </div>
        </div>
        ${peers?.connection}
        ${body}
      </div>
    </dialog>`;
  });
}

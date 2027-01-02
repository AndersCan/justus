import { watch } from "@mantaq/lit";
import type { AcceptedFriendLink, Friend, FriendLink, FriendsFull } from "@justus/core";
import { html, nothing, type TemplateResult } from "lit-html";
import { copy, t } from "../copy/copy";
import type { RefusedWhy } from "../machines/friend-link/answer-friend-link-machine";
import {
  answerFriendLink,
  answerFriendLinkActor,
  shareFriendLink,
  shareFriendLinkActor,
} from "../machines/friend-link/friend-links";
import { open, pathFor } from "../machines/router-machine";
import { buildFriendLink } from "../utils/friend-link";
import { confirmAction } from "./confirm";
import { canShareInvite } from "./invite";
import { qrPicture } from "./invite-qr";
import { modalDialog } from "./modal-dialog";
import { unlessSomebodys } from "./own-computers/unless-somebodys";
import { copyText, shareText } from "./share-text";
import { closeButton, sheet } from "./titled-sheet";
import { toast } from "./toast";

let opener: HTMLElement | undefined;
const shareModal = modalDialog(() => {
  const back = opener?.isConnected === true ? opener : undefined;
  // The next sheet can open by itself, when somebody came.
  opener = undefined;
  return back;
});
const answerModal = modalDialog();

/** The name in the link, which can be empty. */
function shownName(name: string): string {
  return name === "" ? copy("friend_link.who_sent_it") : name;
}

/** The same where the name starts the sentence. */
function shownNameFirst(name: string): string {
  return name === "" ? copy("friend_link.somebody") : name;
}

/** Opens "Add a friend". Focus goes back to the button when it closes. */
export function openAddFriendSheet(event: Event): void {
  opener = event.currentTarget instanceof HTMLElement ? event.currentTarget : undefined;
  shareFriendLink.open();
}

function send(link: FriendLink): Promise<void> {
  const address = buildFriendLink(link);
  return shareText({
    title: copy("friend_link.share_title"),
    text: copy("friend_link.message", { link: address }),
    link: address,
    copied: copy("friend_link.copied"),
    notCopied: copy("friend_link.couldn_t_copy"),
  });
}

async function copyLink(link: FriendLink): Promise<void> {
  const isCopied = await copyText(buildFriendLink(link));
  toast(isCopied ? copy("friend_link.copied") : copy("friend_link.couldn_t_copy"));
}

async function renew(): Promise<void> {
  const isSure = await confirmAction({
    title: copy("friend_link.new_link_title"),
    detail: copy("friend_link.new_link_detail"),
    confirmLabel: copy("friend_link.new_link"),
    cancelLabel: copy("invite.cancel"),
  });
  if (isSure) shareFriendLink.renew();
}

async function removeNewFriend(friend: Friend): Promise<void> {
  const { identity, name } = friend;
  const isSure = await confirmAction({
    title: copy("settings_friends.confirm_title", { name }),
    detail: copy("settings_friends.confirm_detail", { name }),
    about: [{ identity, name }],
    confirmLabel: copy("settings_friends.remove"),
    tone: "danger",
  });
  if (isSure) shareFriendLink.removeNewFriend(identity);
}

function linkButtons(link: FriendLink): TemplateResult {
  const copyStyle = canShareInvite() ? "ui-btn-ghost" : "ui-btn-primary";
  const sendButton = canShareInvite()
    ? html`<button class="ui-btn-primary w-full" type="button" @click=${() => send(link)}>
        ${t("friend_link.send")}
      </button>`
    : nothing;
  return html`${sendButton}
    <button class="${copyStyle} w-full" type="button" @click=${() => copyLink(link)}>
      ${t("invite.copy_link")}
    </button>
    <button class="ui-btn-ghost w-full" type="button" data-new-friend-link @click=${renew}>
      ${t("friend_link.new_link")}
    </button>`;
}

/** The link as a QR code and to send; a box of the same size until it is here. */
function linkBody(link: FriendLink | undefined): TemplateResult {
  const address = link === undefined ? undefined : buildFriendLink(link);
  const buttons = link === undefined ? nothing : linkButtons(link);
  return html`<div class="mt-4">
      ${qrPicture(address, { label: copy("friend_link.qr_code") })}
      <p class="mt-2 text-center text-sm text-muted">${t("friend_link.they_scan_this")}</p>
    </div>
    <p class="mt-4 text-sm text-fg">${t("friend_link.anyone_with_the_link")}</p>
    <div class="mt-4 flex flex-col gap-2">${buttons}</div>
    ${closeButton({ close: shareFriendLink.close })}`;
}

function fullLine(full: FriendsFull): TemplateResult {
  return full === "link" ? t("friend_link.link_full") : t("friend_link.list_full");
}

/** In place of the link: whoever opens it now does not get in. */
function fullBody(full: FriendsFull): TemplateResult {
  const newLink = html`<button
    class="ui-btn-primary mt-4 w-full"
    type="button"
    data-new-friend-link
    @click=${renew}
  >
    ${t("friend_link.new_link")}
  </button>`;
  return html`<p class="mt-3 text-sm text-fg" role="status">${fullLine(full)}</p>
    ${full === "link" ? newLink : nothing} ${closeButton({ close: shareFriendLink.close })}`;
}

function failedBody(): TemplateResult {
  return html`<p class="mt-3 text-sm text-fg" role="alert">${t("friend_link.couldn_t_make")}</p>
    <div class="mt-4 flex justify-end gap-2">
      <button class="ui-btn-ghost" type="button" data-dismiss @click=${shareFriendLink.close}>
        ${t("invite.close")}
      </button>
      <button class="ui-btn-primary" type="button" @click=${shareFriendLink.open}>
        ${t("friend_link.try_again")}
      </button>
    </div>`;
}

interface WordsOptions {
  words: string | undefined;
}

interface AddedOptions extends WordsOptions {
  full: FriendsFull | undefined;
}

/** An ID to compare with the one on the other phone. The name can be empty. */
function idToCheck(name: string, options: WordsOptions): TemplateResult | typeof nothing {
  const { words } = options;
  if (words === undefined) return nothing;
  const isUnnamed = name === "";
  const whose = isUnnamed ? t("friend_sheet.their_words") : t("friend_sheet.words_of", { name });
  const howToCheck = isUnnamed
    ? t("friend_sheet.same_words_on_their_phone")
    : t("friend_sheet.same_words_on_name", { name });
  return html`<p class="mt-3 text-sm font-medium text-fg [overflow-wrap:anywhere]">${whose}</p>
    <p class="mt-1 break-words text-lg font-semibold text-fg" data-friend-words>${words}</p>
    <p class="mt-1 text-sm text-fg [overflow-wrap:anywhere]">${howToCheck}</p>`;
}

/** Somebody came by the link: their ID to check, and the way to put them out again. */
function addedBody(friend: Friend, options: AddedOptions): TemplateResult {
  const { name } = friend;
  const { full } = options;
  const line = html`<p class="mt-3 text-sm text-fg" role="status">${full && fullLine(full)}</p>`;
  return html`${idToCheck(name, options)} ${full === undefined ? nothing : line}
    <div class="mt-4 flex justify-end gap-2">
      <button
        class="ui-btn-ghost text-danger-fg"
        type="button"
        data-remove-new-friend
        @click=${() => removeNewFriend(friend)}
      >
        ${t("friend_link.remove", { name })}
      </button>
      <button class="ui-btn-ghost" type="button" data-dismiss @click=${shareFriendLink.close}>
        ${t("invite.close")}
      </button>
    </div>`;
}

/** The phone that shows its link, and who came by it. */
function shareSheet(): TemplateResult {
  return html`${watch(shareFriendLinkActor, ({ path, payload, context }) => {
    const [state] = path;
    const title = copy("friend_link.add_a_friend");
    if (state === "readingFriendLink") {
      return sheet(title, { modal: shareModal, body: linkBody(undefined) });
    }
    if (state === "showingFriendLink") {
      const { link, full } = payload as { link: FriendLink; full?: FriendsFull };
      const body = full === undefined ? linkBody(link) : fullBody(full);
      return sheet(title, { modal: shareModal, body });
    }
    if (state === "friendLinkFailed")
      return sheet(title, { modal: shareModal, body: failedBody() });
    if (state !== "friendAdded") return nothing;
    const friend = payload as Friend;
    const body = addedBody(friend, { words: context.words, full: context.full });
    return sheet(copy("friend_link.is_your_friend", { name: friend.name }), {
      modal: shareModal,
      body,
    });
  })}`;
}

function refusedLine(why: RefusedWhy): TemplateResult {
  if (why === "ownLink") return t("friend_link.own_link");
  if (why === "listFull") return t("friend_link.list_full");
  // A computer of somebody takes no link: the phone of its person is who does.
  if (why === "notTheirPhone") return t("join_page.on_computer_line");
  return why === "tooManyWaiting" ? t("friend_link.too_many") : t("friend_link.couldn_t_accept");
}

interface RequestOptions {
  isSaving: boolean;
}

function requestButtons(options: RequestOptions): TemplateResult {
  return html`<div class="mt-4 flex justify-end gap-2">
    <button
      class="ui-btn-ghost"
      type="button"
      data-dismiss
      ?disabled=${options.isSaving}
      @click=${answerFriendLink.close}
    >
      ${t("album.decline")}
    </button>
    <button
      class="ui-btn-primary"
      type="button"
      ?disabled=${options.isSaving}
      @click=${answerFriendLink.accept}
    >
      ${t("album.accept")}
    </button>
  </div>`;
}

function refusedBody(why: RefusedWhy): TemplateResult {
  const line = html`<p class="mt-3 text-sm text-fg" role="alert">${refusedLine(why)}</p>`;
  const { close, accept } = answerFriendLink;
  if (why !== "failed") return html`${line} ${closeButton({ close })}`;
  return html`${line}
    <div class="mt-4 flex justify-end gap-2">
      <button class="ui-btn-ghost" type="button" data-dismiss @click=${close}>
        ${t("invite.close")}
      </button>
      <button class="ui-btn-primary" type="button" @click=${accept}>
        ${t("friend_link.try_again")}
      </button>
    </div>`;
}

function waitingBody(link: FriendLink): TemplateResult {
  return html`<p class="mt-3 text-sm text-fg" role="status">
      ${t("invite.you_both_need_justus_open")}
    </p>
    <div class="mt-4 flex justify-end gap-2">
      ${stopWaitingButton(link)}
      <button class="ui-btn-primary" type="button" data-dismiss @click=${answerFriendLink.close}>
        ${t("friend_link.keep_waiting")}
      </button>
    </div>`;
}

function stopWaitingButton(link: FriendLink): TemplateResult {
  const name = shownName(link.name);
  return html`<button
    class="ui-btn-ghost"
    type="button"
    aria-label=${copy("friend_link.stop_waiting_for", { name })}
    @click=${() => answerFriendLink.takeBack(link.secret)}
  >
    ${t("friend_link.stop_waiting")}
  </button>`;
}

/** The phone that opened a link. */
function answerSheet(): TemplateResult {
  return html`${watch(answerFriendLinkActor, ({ path, payload, context }) => {
    const [state] = path;
    if (state === "noFriendLinkOpen" || payload === undefined) return nothing;
    const { link, why } = payload as { link: FriendLink; why?: RefusedWhy };
    const name = shownName(link.name);
    const close = closeButton({ close: answerFriendLink.close });
    const modal = answerModal;
    if (state === "showingFriendRequest" || state === "savingAccept") {
      const isSaving = state === "savingAccept";
      // Somebody's computer could only refuse: it says so at once, without an Accept.
      const ask = unlessSomebodys(() => requestButtons({ isSaving }), {
        instead: () => refusedBody("notTheirPhone"),
      });
      const body = html`${ask}`;
      return sheet(copy("friend_link.wants_to_be_friends", { name: shownNameFirst(link.name) }), {
        modal,
        body,
      });
    }
    if (state === "acceptNotSaved" && why !== undefined) {
      const title = copy("friend_link.wants_to_be_friends", { name: shownNameFirst(link.name) });
      return sheet(why === "ownLink" ? copy("friend_link.add_a_friend") : title, {
        modal,
        body: refusedBody(why),
      });
    }
    if (state === "waitingToTellFriend") {
      return sheet(copy("friend_link.waiting_for", { name }), { modal, body: waitingBody(link) });
    }
    if (state === "alreadyFriends") {
      return sheet(copy("friend_link.you_are_friends", { name }), { modal, body: close });
    }
    if (state === "madeByBlocked") return blockedSheet(name);
    return answeredSheet(link as AcceptedFriendLink, { words: context.words });
  })}`;
}

/** About a second. */
const PAGE_CHANGE_FRAMES = 60;

/** Closes the sheet and goes to Blocked people in Settings, which is far down the page. */
function openBlockedPeople(): void {
  answerFriendLink.close();
  open(pathFor("settings"));
  requestAnimationFrame(() => showBlockedPeople(PAGE_CHANGE_FRAMES));
}

/** The page changes a few frames later, once the old one has moved away. */
function showBlockedPeople(framesLeft: number): void {
  const section = document.querySelector("[data-blocked-people]");
  if (section !== null) section.scrollIntoView({ block: "center" });
  else if (framesLeft > 0) requestAnimationFrame(() => showBlockedPeople(framesLeft - 1));
}

/** The link is of somebody blocked on this phone. */
function blockedSheet(name: string): TemplateResult {
  const body = html`<p class="mt-3 text-sm text-fg">${t("friend_link.unblock_first")}</p>
    <div class="mt-4 flex justify-end gap-2">
      <button
        class="ui-btn-ghost"
        type="button"
        data-dismiss
        @click=${answerFriendLink.close}
      >
        ${t("invite.close")}
      </button>
      <button class="ui-btn-primary" type="button" @click=${openBlockedPeople}>
        ${t("friend_link.open_settings")}
      </button>
    </div>`;
  return sheet(copy("friend_link.from_somebody_blocked", { name }), { modal: answerModal, body });
}

/** What became of an accept: the two are friends, or why not. */
function answeredSheet(link: AcceptedFriendLink, options: WordsOptions): TemplateResult {
  const name = shownName(link.name);
  const close = closeButton({ close: answerFriendLink.close });
  const modal = answerModal;
  if (link.state === "friends") {
    const body = html`${idToCheck(link.name, options)} ${close}`;
    return sheet(copy("friend_link.you_are_friends", { name }), { modal, body });
  }
  if (link.state === "blocked") return blockedSheet(name);
  const body = html`<p class="mt-3 text-sm text-fg">${t("friend_link.ask_for_a_new_one", { name })}</p>
    ${close}`;
  return sheet(copy("friend_link.no_longer_works"), { modal, body });
}

export function friendLinkSheets(): TemplateResult {
  return html`${answerSheet()} ${shareSheet()}`;
}

function waitingRow(accepted: AcceptedFriendLink): TemplateResult {
  const name = shownName(accepted.name);
  return html`<li class="flex items-center justify-between gap-3 py-2" data-friend-waiting>
    <span class="min-w-0 flex-1 text-sm text-muted [overflow-wrap:anywhere]">
      ${t("friend_link.waiting_for", { name })}
    </span>
    ${stopWaitingButton(accepted)}
  </li>`;
}

interface AddFriendRowsOptions {
  /** Whether adding somebody is the main thing to do on the page. */
  isMain: boolean;
}

/** Under the friends on Peers: the accepts that wait, and the way to add somebody. */
export function addFriendRows(options: AddFriendRowsOptions): TemplateResult {
  const waiting = watch(answerFriendLinkActor, ({ context }) => {
    const rows = context.accepted.filter(({ state }) => state === "waiting").map(waitingRow);
    return rows.length === 0
      ? nothing
      : html`<ul class="mt-2 divide-y divide-line border-t border-line">${rows}</ul>`;
  });
  const look = options.isMain ? "ui-btn-primary" : "ui-btn-ghost";
  const add = unlessSomebodys(
    () => html`<button
      class="${look} mt-3"
      type="button"
      data-add-friend
      @click=${openAddFriendSheet}
    >
      ${t("friend_link.add_a_friend")}
    </button>`,
  );
  return html`${waiting} ${add}`;
}

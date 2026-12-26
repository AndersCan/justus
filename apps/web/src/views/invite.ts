import { html, nothing } from "lit-html";
import { keyed } from "lit-html/directives/keyed.js";
import { live } from "lit-html/directives/live.js";
import { ref } from "lit-html/directives/ref.js";
import { repeat } from "lit-html/directives/repeat.js";
import type { FolderSummary, InvitedFriend, InviteLinkSummary, SyncStatus } from "@justus/core";
import { watch } from "@mantaq/lit";
import { join, joinActor, joinViewOf } from "../machines/sharing/join-request";
import { people, peopleActor, type peopleViewModel } from "../machines/people-machine";
import { friendlyError } from "../utils/friendly-error";
import { errorDetails } from "./error-details";
import { isStoreApp } from "../utils/is-store-app";
import { foldersActor } from "../machines/folders-machine";
import { syncActor } from "../machines/sync-machine";
import { buildInviteLink, OWN_PROTOCOL, ownerShown } from "../utils/invite-link";
import { qrPath } from "../utils/qr";
import { linkEndText } from "../utils/time";
import { linkName } from "../utils/link-name";
import { storeUrlFor } from "../utils/store-link";
import {
  inviteLink,
  inviteLinkActor,
  inviteLinkViewOf,
  type InviteLinkView,
} from "../machines/sharing/invite-link";
import { VALID_FOR_LABEL, type ValidFor } from "../machines/sharing/invite-link-machine";
import { friendChoices } from "../machines/sharing/add-friend-machine";
import { confirmAction } from "./confirm";
import { modalDialog } from "./modal-dialog";
import { openAddFriend } from "./add-friend-sheet";
import "./invite-new-link.css";
import { renderJoinSheet } from "./join-sheet";
import { toast } from "./toast";
import { gateway } from "../gateway";

import { copy, t } from "../copy/copy";
export async function copyText(value: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    return false;
  }
}

/** Writes text that may still be on its way. Call it inside the tap: WebKit refuses a
 * clipboard write that starts after the tap but accepts a promise of the text. Without
 * ClipboardItem the text is written once it arrives. False when there is no text or the clipboard refuses. */
export async function copyWhenReady(text: Promise<string | null>): Promise<boolean> {
  if (typeof ClipboardItem !== "function" || typeof navigator.clipboard?.write !== "function") {
    const value = await text;
    return value === null ? false : copyText(value);
  }
  try {
    await navigator.clipboard.write([
      new ClipboardItem({
        "text/plain": text.then((value) =>
          value === null
            ? Promise.reject(new Error("no link"))
            : new Blob([value], { type: "text/plain" }),
        ),
      }),
    ]);
    return true;
  } catch {
    return false;
  }
}

/** The invite link for an album this phone made. Only the Admin's phone can
 * answer a request, so only the Admin's phone has a link; everyone else gets null. */
export function inviteLinkFor(
  folder: FolderSummary,
  myName: string,
  expiresAt: number,
): string | null {
  if (folder.role !== "creator" || !folder.invite) return null;
  return buildInviteLink({
    code: folder.invite.code,
    owner: folder.invite.owner,
    album: folder.name,
    ownerName: myName,
    expiresAt,
    protocol: OWN_PROTOCOL,
  });
}

/** Whether the app may send this link itself. One from before a Remove works for everybody but the person removed. */
function isSendable(link: InviteLinkSummary): boolean {
  return link.endsAt > Date.now() && link.beforeRemove !== true;
}

/** Whether the link that ends at `endsAt` was made before somebody was removed. */
function isFromBeforeRemove(folder: FolderSummary, endsAt: number | undefined): boolean {
  const links = folder.invite?.links ?? [];
  return links.some((l) => l.endsAt === endsAt && l.beforeRemove === true);
}

/** Makes the album's link (or reuses the newest one already made that anybody can use) and returns it once its end time is saved. */
async function madeLink(
  folder: FolderSummary,
  myName: string,
  another = false,
): Promise<{ link: string; expiresAt: number } | null> {
  if (!another) {
    const newest = (folder.invite?.links ?? []).find(isSendable)?.endsAt ?? null;
    if (newest !== null) {
      const link = inviteLinkFor(folder, myName, newest);
      return link === null ? null : { link, expiresAt: newest };
    }
  }
  // The machine keeps the link it made last, also when that one is from before a Remove.
  const { expiresAt: lastMade } = inviteLinkViewOf(inviteLinkActor.snapshot());
  if (another || isFromBeforeRemove(folder, lastMade))
    inviteLink.makeNewLink(folder.id, folder.invite?.code ?? "");
  else inviteLink.createLink(folder.id, folder.invite?.code ?? "");
  await inviteLinkActor.settled();
  const view = inviteLinkViewOf(inviteLinkActor.snapshot());
  if (
    view.state !== "linkMade" ||
    view.folderId !== folder.id ||
    view.expiresAt === undefined ||
    view.code !== (folder.invite?.code ?? "")
  )
    return null;
  const link = inviteLinkFor(folder, myName, view.expiresAt);
  return link === null ? null : { link, expiresAt: view.expiresAt };
}

/** The store apps' WebViews have no Web Share, so they open the phone's own sheet. */
export function canShareInvite(): boolean {
  return isStoreApp() || typeof navigator.share === "function";
}

/** Phone's share sheet in the store apps, the browser's when it has one, otherwise copy. */
export async function shareInvite(folder: FolderSummary, myName: string) {
  const made = await madeLink(folder, myName);
  if (made) await sendInviteMessage(folder, made.link);
}

interface CopyResult {
  isCopied: boolean;
  /** The end time of the link; names the link. */
  endsAt: number;
}

/** Says how a copy ended. A refused one shows the link as text in the invite sheet; trying again would be refused again. */
function tellCopyResult({ isCopied, endsAt }: CopyResult) {
  if (isCopied) {
    people.linkCopied();
    toast(copy("invite.invite_link_copied"));
    return;
  }
  people.linkNotCopied(endsAt);
  const { inviteShown } = peopleActor.snapshot().context;
  if (!inviteShown) toast(copy("invite.couldn_t_copy_the_invite_2"));
}

/** Shares the invite message, or copies the link where there is no menu or it failed. */
async function sendInviteMessage(folder: FolderSummary, link: string) {
  const text = copy("invite.ask_to_join_my_justus", { name: folder.name, link });
  if (isStoreApp()) {
    // Closing the sheet looks like sending from it; the Copy button is the fallback.
    await gateway.share.send(text);
    return;
  }
  if (typeof navigator.share === "function") {
    try {
      await navigator.share({ title: copy("invite.justus_album", { name: folder.name }), text });
      return;
    } catch (error) {
      // Closing the menu sends nothing and needs no word.
      if ((error as { name?: unknown } | null)?.name === "AbortError") return;
      // failed: fall through to copy
    }
  }
  toast(
    (await copyText(link))
      ? copy("invite.invite_link_copied")
      : copy("invite.couldn_t_copy_the_invite_2"),
  );
}

/** A second tap while the first copy is still working does nothing. */
let copyWaiting = false;

interface CopyMadeLinkOptions {
  myName: string;
  /** Makes one more link while others work. */
  another: boolean;
}

/** Copies a link inside the tap and says so. A toast says it: the card redraws once the album lists its first link. */
async function copyMadeLink(folder: FolderSummary, options: CopyMadeLinkOptions) {
  if (copyWaiting) return;
  copyWaiting = true;
  try {
    // The write starts inside the tap, before the end time is saved.
    const pending = madeLink(folder, options.myName, options.another);
    const isCopied = await copyWhenReady(pending.then((made) => made?.link ?? null));
    const made = await pending;
    if (made) tellCopyResult({ isCopied, endsAt: made.expiresAt });
  } finally {
    copyWaiting = false;
  }
}

/** A row's own link, sent as Send invite link sends: no save, the end time is already kept. */
async function shareRowLink(folder: FolderSummary, myName: string, endsAt: number) {
  const link = inviteLinkFor(folder, myName, endsAt);
  if (link !== null) await sendInviteMessage(folder, link);
}

/** A row's own link: no save, the end time is already kept. */
async function copyRowLink(folder: FolderSummary, myName: string, endsAt: number) {
  const link = inviteLinkFor(folder, myName, endsAt);
  if (link !== null) tellCopyResult({ isCopied: await copyText(link), endsAt });
}

async function endRow(folder: FolderSummary, endsAt: number) {
  const ok = await confirmAction({
    title: copy("invite.end_this_link_title"),
    detail: copy("invite.end_link_detail"),
    confirmLabel: copy("invite.end_link"),
    cancelLabel: copy("invite.cancel"),
    tone: "danger",
  });
  if (ok) inviteLink.endLink(folder.id, { endsAt });
}

/** A button that is only text, for what is rarely wanted. */
const QUIET_BUTTON = "ui-btn-ghost bg-transparent px-2";

interface LinkRowOptions {
  link: InviteLinkSummary;
  myName: string;
  view: InviteLinkView;
  now: number;
  /** The one live link, which the main button already sends. */
  only: boolean;
}

/** One live link: which one it is, and turning it off. With several links each row also sends or copies its own. */
function linkRow(folder: FolderSummary, options: LinkRowOptions) {
  const { link, myName, view, now, only } = options;
  const { endsAt } = link;
  const end = linkEndText(endsAt, now);
  const name = linkName(link, now);
  function send() {
    void shareRowLink(folder, myName, endsAt);
  }
  function copyLink() {
    void copyRowLink(folder, myName, endsAt);
  }
  function turnOffLink() {
    void endRow(folder, endsAt);
  }
  const sendButton = canShareInvite()
    ? html`<button
        class="ui-btn-ghost"
        aria-label=${copy("invite.send_the_link_that_works_until", { end })}
        @click=${send}
      >
        ${t("invite.send")}
      </button>`
    : nothing;
  const copyButton = html`<button
    class="ui-btn-ghost"
    aria-label=${copy("invite.copy_the_link_that_works_until", { end })}
    @click=${copyLink}
  >
    ${t("invite.copy")}
  </button>`;
  const nameLine = name ? html`<span class="block">${name}</span>` : nothing;
  const sendButtons = only ? nothing : html`${sendButton}${copyButton}`;
  const isEnding = view.state === "endingLink" && view.endingEndsAt === endsAt;
  return html`<li
    class="flex flex-wrap items-center justify-between gap-2 py-2"
    data-link-row
    data-ends-at=${endsAt}
  >
    <span class="min-w-0 flex-1 text-sm text-fg">
      ${nameLine}
      <span class="text-muted">${t("invite.works_until", { end })}</span>
    </span>
    <span class="flex shrink-0 gap-2">
      ${sendButtons}
      <button
        class="${QUIET_BUTTON} text-danger-fg"
        ?disabled=${isEnding}
        aria-label=${copy("invite.end_the_link_that_works_until", { end })}
        @click=${turnOffLink}
      >
        ${t("invite.end_link")}
      </button>
    </span>
  </li>`;
}

interface LinkListOptions {
  links: InviteLinkSummary[];
  myName: string;
  view: InviteLinkView;
  now: number;
}

/** The album's links that still work, newest first. One link the main button sends needs no heading and no buttons of its own to send it. */
function linkList(folder: FolderSummary, options: LinkListOptions) {
  const { links, myName, view, now } = options;
  if (links.length === 0) return nothing;
  const only = links.length === 1 && isSendable(links[0]);
  const heading = only
    ? nothing
    : html`<h4 class="ui-label mt-4 mb-1">${t("invite.live_invite_links")}</h4>`;
  const rows = repeat(
    links,
    ({ endsAt }) => endsAt,
    (link) => linkRow(folder, { link, myName, view, now, only }),
  );
  return html`${heading}
    <ul class="mt-2 divide-y divide-line">
      ${rows}
    </ul>`;
}

/** Copies the album's current link and says whether it worked; used by the toast after a removal. */
export async function copyInviteLink(folder: FolderSummary, myName: string) {
  const made = await madeLink(folder, myName);
  toast(
    made && (await copyText(made.link))
      ? copy("invite.invite_link_copied")
      : copy("invite.couldn_t_copy_the_invite_2"),
  );
}

async function turnOff(folder: FolderSummary) {
  if (!folder.invite) return;
  const ok = await confirmAction({
    title: copy("invite.turn_off_links_you_sent"),
    detail: copy("invite.links_you_sent_for_this"),
    confirmLabel: copy("invite.turn_off"),
    tone: "danger",
  });
  if (ok) inviteLink.turnOffLink(folder.id, folder.invite.code);
}

function qrCode(link: string) {
  const { size, d } = qrPath(link);
  return html`<svg
    viewBox="-2 -2 ${size + 4} ${size + 4}"
    class="mx-auto h-48 w-48 rounded-xl bg-white"
    role="img"
    aria-label=${copy("invite.qr_code_for_the_invite")}
    shape-rendering="crispEdges"
  >
    <path d="${d}" fill="#000" />
  </svg>`;
}

/** The joiner's six words and what to do with them if the inviter asks; on the waiting and update screens; null until the stored ask has them. */
export function checkCodeLine(code: string | undefined, ownerName: string) {
  if (!code) return null;
  const owner = ownerShown(ownerName, "mid");
  return html`<p class="mt-3 text-sm text-muted">${t("invite.may_ask_you_for_these", { owner })}</p>
    <p class="mt-1 break-words text-sm font-semibold text-fg">${code}</p>`;
}

/** Shown to the Admin while friend invites wait for a friend to open Justus; null when none wait. */
export function waitingLine(waitingFor: string[] | undefined): string | null {
  if (!waitingFor || waitingFor.length === 0) return null;
  return copy("invite.waiting_for_friends");
}

/** The page's button that opens the invite sheet. */
function inviteButton(): HTMLElement | undefined {
  return document.querySelector<HTMLElement>("[data-invite-open]") ?? undefined;
}

interface DeclinedRowOptions {
  folderId: string;
  name: string | undefined;
}

/** One friend who declined, with Clear. The row leaves with its button, so focus moves to the Invite button. */
function declinedRow(identity: string, options: DeclinedRowOptions) {
  const { folderId, name } = options;
  const shown = name ?? t("invite.someone_you_invited");
  const label = name ? copy("invite.clear_name_s_declined_invite", { name }) : nothing;
  function clear() {
    inviteButton()?.focus();
    void gateway.clearDeclinedFriend(folderId, identity);
  }
  return html`<li
    class="flex items-center justify-between gap-2 py-2"
    data-declined-friend=${identity}
  >
    <span class="min-w-0 text-sm text-fg">
      <span class="font-semibold">${shown}</span>
      <span class="block text-xs text-muted">${t("member.declined_your_invite")}</span>
    </span>
    <button class="ui-btn-ghost shrink-0" aria-label=${label} @click=${clear}>
      ${t("invite.clear")}
    </button>
  </li>`;
}

/** The friends the Admin invited who are not in the album: those who have not joined, each with Cancel invite, then those who declined, each with Clear. An identity that already joined is left out. */
function invitedList(
  folder: FolderSummary,
  memberIdentities: string[],
  friends: Record<string, string>,
  busy: boolean,
  takeBackError: string | null,
) {
  const invited = (folder.invitedFriends ?? []).filter(
    (f: InvitedFriend) => !memberIdentities.includes(f.identity),
  );
  const declined = (folder.declinedFriends ?? []).filter(
    (identity) => !memberIdentities.includes(identity),
  );
  const empty = invited.length === 0 && declined.length === 0;
  if (empty && !takeBackError) return nothing;
  const declinedRows = declined.map((identity) =>
    declinedRow(identity, { folderId: folder.id, name: friends[identity] }),
  );
  return html`<div class="mt-4">
    ${
      empty
        ? nothing
        : html`<h3 class="ui-label mb-1">${t("invite.invited_not_in_yet")}</h3>
            <ul class="divide-y divide-line">
              ${invited.map((f) => {
                const name = friends[f.identity];
                return html`<li class="flex items-center justify-between gap-2 py-2">
                  <span class="min-w-0 text-sm text-fg">
                    <span class="font-semibold">${name ?? t("invite.someone_you_invited")}</span>
                    <span class="block text-xs text-muted"
                      >${
                        f.role === "member"
                          ? t("member.invited_can_add_photos")
                          : t("member.invited_can_only_look")
                      }</span
                    >
                  </span>
                  <button
                    class="ui-btn-ghost shrink-0"
                    ?disabled=${busy}
                    aria-label=${
                      name
                        ? copy("invite.take_back_name_s_invite", { name })
                        : copy("invite.take_back_this_invite")
                    }
                    @click=${() => people.takeBackInvite(folder.id, f.identity, name ?? "")}
                  >
                    ${t("invite.take_back")}
                  </button>
                </li>`;
              })}
              ${declinedRows}
            </ul>`
    }
    ${
      takeBackError
        ? html`<p class="mt-2 text-xs text-danger-fg" role="alert">
            ${copy("invite.couldn_t_take_back_the_invite")} ${friendlyError(takeBackError, "")}
            </p>
            ${errorDetails(takeBackError)}`
        : null
    }
  </div>`;
}

const inviteModal = modalDialog(inviteButton);

interface InviteSectionOptions {
  myName: string;
  admin: string;
  shown: boolean;
  qrShown: boolean;
  uncopiedEndsAt?: number;
  memberIdentities: string[];
  friends: Record<string, string>;
  busy: boolean;
  takeBackError?: ReturnType<typeof peopleViewModel>["takeBackError"];
}

/** Who is invited but not in yet, and the invite sheet. */
export function inviteSection(folder: FolderSummary, options: InviteSectionOptions) {
  const { shown, memberIdentities, friends, busy, takeBackError } = options;
  if (folder.role !== "creator" || !folder.invite) return askAdminCard(folder, options);
  const waiting = waitingLine(folder.waitingFor);
  const waitingText = waiting
    ? html`<p class="text-sm text-muted" role="status">${waiting}</p>`
    : nothing;
  const invited = invitedList(folder, memberIdentities, friends, busy, takeBackError ?? null);
  const hasInvited = waiting !== null || invited !== nothing;
  const card = hasInvited
    ? html`<section class="ui-card p-5">${waitingText} ${invited}</section>`
    : nothing;
  const sheet = shown
    ? html`<dialog
        class="ui-sheet-dialog"
        aria-label=${copy("invite.invite_people")}
        ${ref(inviteModal)}
      >
        <div class="justus-sheet ui-sheet">
          ${invitePanel(folder, options)}
        </div>
      </dialog>`
    : nothing;
  return html`${card} ${sheet}`;
}

interface AskAdminOptions {
  admin: string;
}

function askAdminCard({ name }: FolderSummary, { admin }: AskAdminOptions) {
  return html`
    <section class="ui-card p-5">
      <h2 class="ui-label mb-1">${t("invite.invite_people")}</h2>
      <p class="text-sm text-fg">${t("invite.ask_for_the_invite_link", { admin, name })}</p>
    </section>
  `;
}

interface InvitePanelOptions {
  myName: string;
  admin: string;
  qrShown: boolean;
  /** The end time of the link the phone refused to copy. */
  uncopiedEndsAt?: number;
  memberIdentities?: string[];
  friends?: Record<string, string>;
}

/** The invite sheet's content: one tap sends the link (share sheet, or copy where there is none). The link
 * itself is drawn only after the phone refused to copy it; the QR, for someone standing next to you, only after a tap and only once a link is made.
 * Only the Admin has a link; members are told who to ask. */
export function invitePanel(folder: FolderSummary, options: InvitePanelOptions) {
  if (folder.role !== "creator" || !folder.invite) return askAdminCard(folder, options);
  return watch(inviteLinkActor, (snapshot) =>
    invitePanelBody(folder, { ...options, view: inviteLinkViewOf(snapshot) }),
  );
}

interface ShownLinkOptions {
  view: InviteLinkView;
  myName: string;
}

/** The link the QR code shows: the one the main button sends, or the one just made that the album does not list yet. */
function shownLink(folder: FolderSummary, options: ShownLinkOptions) {
  const { view, myName } = options;
  const isMadeHere = view.folderId === folder.id && view.code === (folder.invite?.code ?? "");
  const listed = (folder.invite?.links ?? []).find(isSendable)?.endsAt;
  const endsAt = listed ?? (isMadeHere ? view.expiresAt : undefined);
  if (endsAt === undefined || isFromBeforeRemove(folder, endsAt)) return undefined;
  return inviteLinkFor(folder, myName, endsAt) ?? undefined;
}

interface UncopiedLinkOptions extends ShownLinkOptions {
  uncopiedEndsAt: number | undefined;
}

/** Called before the line is on the page. */
function bringIntoView(line: Element | undefined) {
  if (line) requestAnimationFrame(() => line.scrollIntoView({ block: "nearest" }));
}

/** The link the phone refused to copy, as text one long press selects whole; nothing once that link no longer works. */
function uncopiedLink(folder: FolderSummary, options: UncopiedLinkOptions) {
  const { view, myName, uncopiedEndsAt } = options;
  if (uncopiedEndsAt === undefined || uncopiedEndsAt <= Date.now()) return nothing;
  const isListed = (folder.invite?.links ?? []).some(({ endsAt }) => endsAt === uncopiedEndsAt);
  const isMadeHere = view.folderId === folder.id && view.code === (folder.invite?.code ?? "");
  if (!isListed && !(isMadeHere && view.expiresAt === uncopiedEndsAt)) return nothing;
  const link = inviteLinkFor(folder, myName, uncopiedEndsAt);
  // Another link's refusal is a new line: it comes into view and is announced again.
  return keyed(
    uncopiedEndsAt,
    html`<div class="rounded-xl border border-line p-3" data-uncopied-link ${ref(bringIntoView)}>
      <p class="text-sm text-danger-fg" role="alert">${t("logs.couldn_t_copy_select_and")}</p>
      <p class="mt-2 select-all break-all text-sm text-fg">${link}</p>
    </div>`,
  );
}

function linkBlockedFor(folder: FolderSummary, view: InviteLinkView) {
  return view.state === "turningOff" || folder.invite?.code === view.offCode;
}

interface InviteButtonsOptions {
  myName: string;
  blocked: boolean;
}

function inviteButtons(folder: FolderSummary, options: InviteButtonsOptions) {
  const { myName, blocked } = options;
  function copyClick() {
    void copyMadeLink(folder, { myName, another: false });
  }
  function shareClick() {
    void shareInvite(folder, myName);
  }
  if (!canShareInvite()) {
    return html`<button class="ui-btn-primary w-full" ?disabled=${blocked} @click=${copyClick}>
      ${t("invite.copy_invite_link")}
    </button>`;
  }
  return html`<button class="ui-btn-primary w-full" ?disabled=${blocked} @click=${shareClick}>
      ${t("invite.send_invite_link")}
    </button>
    <button class="ui-btn-ghost w-full" ?disabled=${blocked} @click=${copyClick}>
      ${t("invite.copy_link")}
    </button>`;
}

/** Closes the invite sheet and opens the friend picker; focus comes back to the page's Invite button. */
function addFriendInstead(folder: FolderSummary, options: AddFriendOptions) {
  const opener = inviteButton();
  people.closeInvite();
  if (!opener) return;
  openAddFriend(
    opener,
    { folderId: folder.id, albumName: folder.name },
    options.friends,
    options.taken,
  );
}

interface AddFriendOptions {
  friends: Record<string, string>;
  /** In the album already, or invited. */
  taken: string[];
}

function friendPart(folder: FolderSummary, options: AddFriendOptions) {
  const { friends, taken } = options;
  const choices = friendChoices(
    Object.entries(friends).map(([identity, name]) => ({ identity, name })),
    taken,
  );
  if (choices.length === 0) {
    const hasFriends = Object.keys(friends).length > 0;
    return hasFriends
      ? html`<p class="mt-4 text-sm text-muted">${t("invite.all_friends_in_or_invited")}</p>`
      : nothing;
  }
  function open() {
    addFriendInstead(folder, options);
  }
  return html`<button class="ui-btn-ghost mt-4 w-full" @click=${open}>
      ${t("invite.add_a_friend")}
    </button>
    <h4 class="ui-label mt-4">${t("invite.or_send_a_link")}</h4>`;
}

const LINK_TIMES: ValidFor[] = ["10m", "1h", "1d", "7d"];

/** How long the next link works. It says nothing about links already made, so with one live it is folded away with the button that makes another. */
function linkTimePicker({ validFor }: InviteLinkView) {
  function pick(event: Event) {
    const select = event.currentTarget;
    if (!(select instanceof HTMLSelectElement)) return;
    const picked = LINK_TIMES.find((time) => time === select.value);
    if (picked) inviteLink.chooseLinkTime(picked);
  }
  function choice(time: ValidFor) {
    const isPicked = time === validFor;
    const label = VALID_FOR_LABEL[time];
    return html`<option value=${time} .selected=${live(isPicked)}>${label}</option>`;
  }
  const choices = LINK_TIMES.map(choice);
  return html`<label class="flex items-center gap-2 text-sm text-fg">
    ${t("invite.link_works_for")}
    <select class="ui-input w-auto py-1" @change=${pick}>
      ${choices}
    </select>
  </label>`;
}

interface NewLinkPartOptions {
  view: InviteLinkView;
  myName: string;
  blocked: boolean;
}

/** One more link while another works. Open, it hides the part that sends the old link (invite-new-link.css), so the time picked is the time sent.
 * The sheet grows upwards: the lowest line lands under the finger that opened this, so it is text, and a second tap makes no link. */
function newLinkPart(folder: FolderSummary, options: NewLinkPartOptions) {
  const { view, myName, blocked } = options;
  function makeAnother(event: Event) {
    const fold = event.currentTarget instanceof Element && event.currentTarget.closest("details");
    if (fold) {
      fold.open = false;
      fold.querySelector("summary")?.focus();
    }
    void copyMadeLink(folder, { myName, another: true });
  }
  return html`<details class="group mt-4 border-t border-line" data-new-link>
    <summary
      class="ui-focus flex min-h-11 cursor-pointer list-none items-center justify-between text-sm font-medium text-fg"
    >
      <span>${t("invite.make_a_new_link")}</span>
      <span class="text-muted transition group-open:rotate-90" aria-hidden="true">›</span>
    </summary>
    <div class="flex flex-col gap-2 pb-4">
      ${linkTimePicker(view)}
      <button class="ui-btn-primary w-full" ?disabled=${blocked} @click=${makeAnother}>
        ${t("invite.make_and_copy_link")}
      </button>
      <p class="text-sm text-muted">${t("invite.send_it_in_any_chat")}</p>
    </div>
  </details>`;
}

interface QrPartOptions {
  folder: FolderSummary;
  myName: string;
  blocked: boolean;
  qrShown: boolean;
}

/** The QR code once a link exists. Before that, the button makes one the same way Send does, then the code shows. */
function qrPart(link: string | undefined, options: QrPartOptions) {
  const { folder, myName, blocked, qrShown } = options;
  if (qrShown && link !== undefined) {
    return html`<div class="mt-2">${qrCode(link)}</div>
      <p class="text-center text-xs text-muted">${t("invite.they_scan_this_with_their")}</p>`;
  }
  function showQr() {
    people.showQr();
    if (link === undefined) void madeLink(folder, myName);
  }
  return html`<button class="ui-btn-ghost w-full" ?disabled=${blocked} @click=${showQr}>
    ${t("invite.with_them_now_show_a")}
  </button>`;
}

interface InvitePanelBodyOptions extends InvitePanelOptions {
  view: InviteLinkView;
}

function invitePanelBody(folder: FolderSummary, options: InvitePanelBodyOptions) {
  const { view, myName, qrShown, uncopiedEndsAt, memberIdentities = [], friends = {} } = options;
  // A friend who already holds an invite is listed on the page, not offered again.
  const taken = [...memberIdentities, ...(folder.invitedFriends ?? []).map((f) => f.identity)];
  // Until the album shows its new code, a fresh link would carry the one just turned off.
  const linksOff = view.offFolderId === folder.id;
  const blocked = linkBlockedFor(folder, view);
  const now = Date.now();
  const links = (folder.invite?.links ?? []).filter((l) => l.endsAt > now);
  const hasSendable = links.some(isSendable);
  function turnAllOff() {
    void turnOff(folder);
  }
  const pickerFirst = hasSendable ? nothing : html`<div class="mt-4">${linkTimePicker(view)}</div>`;
  const newLink = hasSendable ? newLinkPart(folder, { view, myName, blocked }) : nothing;
  const offLine = linksOff
    ? html`<p class="mt-2 text-sm text-fg" role="status">
        ${t("invite.links_turned_off_links_you")}
      </p>`
    : nothing;
  const allOff = linksOff
    ? nothing
    : html`<button
        class="${QUIET_BUTTON} -mx-2 mt-2 block text-danger-fg"
        ?disabled=${view.state === "turningOff"}
        @click=${turnAllOff}
      >
        ${t("invite.turn_off_links_you_sent_2")}
      </button>`;
  // Under the buttons: the link itself when the phone refused to copy it, then where to send it.
  const chatLine = blocked
    ? nothing
    : html`${uncopiedLink(folder, { view, myName, uncopiedEndsAt })}
        <p class="text-sm text-muted">${t("invite.send_it_in_any_chat")}</p>`;
  const link = shownLink(folder, { view, myName });
  return html`
    <h3 class="text-base font-semibold text-fg">${t("invite.invite_people")}</h3>
    ${offLine} ${friendPart(folder, { friends, taken })}
    <p class="mt-2 text-sm text-muted">
      ${t("invite.send_the_link_to_people", { name: folder.name })}
    </p>
    ${pickerFirst}
    <div class="mt-4 flex flex-col gap-2" data-send-link>
      ${inviteButtons(folder, { myName, blocked })} ${chatLine} ${qrPart(link, { folder, myName, blocked, qrShown })}
    </div>
    ${linkList(folder, { links, myName, view, now })} ${newLink} ${allOff}
    <p class="mt-2 text-xs text-muted">${t("invite.both_of_you_need_justus")}</p>
    <div class="mt-4 flex justify-end">
      <button
        class="ui-btn-ghost"
        data-dismiss
        autofocus
        @click=${people.closeInvite}
      >
        ${t("invite.close")}
      </button>
    </div>
  `;
}

/** The joiner's screens: ask, waiting, not accepted. Rendered once, app-wide. */
export function joinSheet() {
  return watch(joinActor, (snapshot) => {
    const view = joinViewOf(snapshot);
    const { invite } = view;
    if (!invite) return renderJoinSheet(view, join);
    return renderJoinSheet(view, join, {
      storeUrl: storeUrlFor({
        userAgent: navigator.userAgent,
        maxTouchPoints: navigator.maxTouchPoints,
      }),
      asked: watch(foldersActor, (f) => {
        const ask = f.context.asks.find((a) => a.code === invite.code);
        if (!ask || ask.closed) return undefined;
        const declined = ask.status === "declined" || ask.declinedEarlier;
        const line = declined
          ? t("invite.didn_t_accept_your_request", { owner: ownerShown(invite.ownerName, "start") })
          : t("join_request.your_request_wasn_t_answered");
        return html`<p class="mt-3 text-sm text-fg">${line}</p>`;
      }),
      checkCode: watch(foldersActor, (f) =>
        checkCodeLine(
          f.context.asks.find((a) => a.code === invite.code)?.checkCode,
          invite.ownerName,
        ),
      ),
    });
  });
}

/** Who to name when waiting on the Admin: their name once known, else the role. */
export function adminName(status: AdminStatus | null | undefined): string {
  return knownAdminName(status) || copy("notices.the_admin");
}

type AdminStatus = { members: { admin: boolean; name: string }[] };

/** The Admin's name from the album's member list, or "" when the list has none yet. */
export function knownAdminName(status: AdminStatus | null | undefined): string {
  const name = status?.members.find((m) => m.admin)?.name;
  return name && name !== "Unknown device" ? name : "";
}

/** Shown on an album this device joined and the Admin hasn't approved yet:
 * it can already see the photos, but not add any. */
export function waitingForAdmin() {
  return watch(syncActor, (s) => pendingCard(s.context.status));
}

/** The warn card for a pending album, or null when the album is not pending. */
export function pendingCard(status: SyncStatus | null) {
  const admin = ownerShown(knownAdminName(status), "start");
  return status?.folder?.pending
    ? html`<div class="ui-card-warning flex items-center gap-3 p-4" role="status">
        <span
          class="h-2 w-2 shrink-0 animate-pulse rounded-full bg-warn motion-reduce:animate-none"
        ></span>
        <p class="text-sm text-fg">
          <span class="font-semibold">${t("invite.you_can_look_but_not")}</span>
          ${t("invite.needs_to_open_justus_to", { admin })}
        </p>
      </div>`
    : null;
}

/** Invites that reach the app from outside: a link opened by the host at cold
 * start (`window.__justusInvite`) or later (a `justus:invite` event). A link from the web
 * address opens first; the host's cold-start link, if any, replaces it while held. */
export function listenForHostInvites(addressLink?: string) {
  const w = window as unknown as { __justusInvite?: string };
  if (addressLink !== undefined) join.openLink(addressLink);
  if (w.__justusInvite) {
    join.openLink(w.__justusInvite);
    delete w.__justusInvite;
  }
  window.addEventListener("justus:invite", (e) => {
    const text = (e as CustomEvent<string>).detail;
    if (typeof text === "string") join.openLink(text);
  });
}

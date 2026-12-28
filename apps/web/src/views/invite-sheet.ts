import type { FolderSummary } from "@justus/core";
import { watch } from "@mantaq/lit";
import { html, nothing, type TemplateResult } from "lit-html";
import { keyed } from "lit-html/directives/keyed.js";
import { ref } from "lit-html/directives/ref.js";
import { copy, t } from "../copy/copy";
import { people, type InvitePart } from "../machines/people-machine";
import { friendChoices } from "../machines/sharing/add-friend-machine";
import {
  inviteLink,
  inviteLinkActor,
  inviteLinkViewOf,
  type InviteLinkView,
} from "../machines/sharing/invite-link";
import {
  linkTimeFor,
  VALID_FOR_LABEL,
  type ValidFor,
} from "../machines/sharing/invite-link-machine";
import { activeLinks, inviteTop, type InviteTop } from "../utils/invite-state";
import type { RequestRow } from "../utils/people";
import { openAddFriend } from "./add-friend-sheet";
import { requestLineText } from "./gallery";
import {
  canShareInvite,
  copyMadeLink,
  inviteButton,
  inviteLinkFor,
  madeLink,
  shareInvite,
} from "./invite";
import { activeLinksPart } from "./invite-active-links";
import { qrCodePart } from "./invite-qr";
import { longerTimePart, newLinkTimePart } from "./invite-time";
import { inviteTopPart } from "./invite-top";
import { modalDialog } from "./modal-dialog";

export interface InviteSheetOptions {
  /** The part on screen; missing while the sheet is closed. */
  part: InvitePart | undefined;
  myName: string;
  /** The end time of the link the phone refused to copy. */
  uncopiedEndsAt?: number;
  memberIdentities: string[];
  friends: Record<string, string>;
  /** Who wants to join this album. */
  requests: readonly RequestRow[];
  /** Nobody but the Admin is in the album. */
  isAlone: boolean;
}

/** Set by a tap on the row that says who wants to join: the closing sheet hands focus to the requests. */
let isGoingToRequests = false;

function focusAfterClose(): Element | undefined {
  const requests = document.querySelector("[data-requests-heading]");
  const target = isGoingToRequests && requests ? requests : inviteButton();
  isGoingToRequests = false;
  return target;
}

const inviteModal = modalDialog(focusAfterClose);

/** Closes the sheet and shows the requests on the page under it. */
export function goToRequests() {
  isGoingToRequests = true;
  people.closeInvite();
}

/** The dialog stays open between its parts, so `autofocus` has no say when the next one appears. */
function focusHeading(heading: Element | undefined) {
  if (heading instanceof HTMLElement) queueMicrotask(() => heading.focus());
}

/** One state of the sheet, worked out once per draw. */
export interface SheetState {
  view: InviteLinkView;
  now: number;
  top: InviteTop;
  /** No link can be made until the album shows its new code. */
  isBlocked: boolean;
  /** A computer takes the requests, so this phone may be off when they join. */
  hasComputer: boolean;
}

/** What a part of the sheet draws from. */
export interface SheetPartOptions extends InviteSheetOptions {
  state: SheetState;
}

/** The row under the title while somebody wants to join; a tap goes to the requests. */
export function wantsToJoinRow(requests: readonly RequestRow[]): TemplateResult | typeof nothing {
  if (requests.length === 0) return nothing;
  const oldest = requests.reduce((a, b) => (b.requestedAt < a.requestedAt ? b : a));
  return html`<button
    class="ui-card ui-focus flex min-h-11 w-full items-center gap-3 px-4 py-3 text-left text-sm font-medium text-fg"
    type="button"
    data-invite-request
    @click=${goToRequests}
  >
    <span class="min-w-0 flex-1 [overflow-wrap:anywhere]"
      >${requestLineText(oldest, requests.length)}</span
    >
    <span class="text-muted" aria-hidden="true">›</span>
  </button>`;
}

/** The main send button, then Show QR code and Copy link; all disabled while blocked. */
export function sendButtons(folder: FolderSummary, options: SheetPartOptions): TemplateResult {
  const { state, myName, requests } = options;
  const { top, isBlocked } = state;
  const canShare = canShareInvite();
  const isResend = top.kind === "turnedOff" || top.kind === "ranOut";
  const mainClass = requests.length > 0 ? "ui-btn-ghost" : "ui-btn-primary";
  const sendLabel = isResend ? t("invite.send_new_invite_link") : t("invite.send_invite_link");
  const mainLabel = canShare ? sendLabel : t("invite.copy_invite_link");
  function onMain() {
    return canShare ? shareInvite(folder, myName) : copyMadeLink(folder, myName);
  }
  function onQr() {
    return showQr(folder, myName);
  }
  function onCopy() {
    return copyMadeLink(folder, myName);
  }
  const qrButton = html`<button
    class="ui-btn-ghost min-h-11 w-full"
    type="button"
    ?disabled=${isBlocked}
    @click=${onQr}
  >
    ${t("invite.show_qr_code")}
  </button>`;
  const secondRow = canShare
    ? html`<div class="grid grid-cols-2 gap-2">
        ${qrButton}
        <button
          class="ui-btn-ghost min-h-11 w-full"
          type="button"
          ?disabled=${isBlocked}
          @click=${onCopy}
        >
          ${t("invite.copy_link")}
        </button>
      </div>`
    : qrButton;
  return html`<button
      class="${mainClass} min-h-11 w-full"
      type="button"
      ?disabled=${isBlocked}
      @click=${onMain}
    >
      ${mainLabel}
    </button>
    ${secondRow}`;
}

/** The link the phone refused to copy, selectable as text; keyed by its end so a new refusal is announced again. */
export function uncopiedLink(folder: FolderSummary, options: SheetPartOptions): unknown {
  const { uncopiedEndsAt, state, myName } = options;
  if (uncopiedEndsAt === undefined) return nothing;
  const { view, now } = state;
  const isThisFolder = view.folderId === folder.id && view.code === (folder.invite?.code ?? "");
  const isActive = activeLinks(folder, { view, now }).some((l) => l.endsAt === uncopiedEndsAt);
  const isShown = isThisFolder && view.expiresAt === uncopiedEndsAt;
  if (!isActive && !isShown) return nothing;
  const link = inviteLinkFor(folder, myName, uncopiedEndsAt) ?? "";
  return keyed(
    uncopiedEndsAt,
    html`<div class="rounded-xl border border-line p-3" data-uncopied-link ${ref(scrollIntoPlace)}>
      <p class="text-sm text-danger-fg" role="alert">${t("logs.couldn_t_copy_select_and")}</p>
      <p class="mt-2 select-all break-all text-sm text-fg">${link}</p>
    </div>`,
  );
}

function scrollIntoPlace(element: Element | undefined) {
  if (!(element instanceof HTMLElement)) return;
  requestAnimationFrame(() => element.scrollIntoView({ block: "nearest" }));
}

/** The line about time: a change button when a link is live, otherwise the validity with a change button. */
export function timeRow(folder: FolderSummary, state: SheetState): TemplateResult {
  const { view, top, isBlocked } = state;
  function onChange() {
    people.showInvitePart("time");
  }
  if (top.kind === "live") {
    return html`<div class="flex items-center">
      <button
        class="ui-btn-ghost min-h-11 bg-transparent px-0 text-left"
        type="button"
        ?disabled=${isBlocked}
        @click=${onChange}
      >
        ${t("invite.change_time")}
      </button>
    </div>`;
  }
  return html`<div class="flex items-center justify-between text-sm text-fg">
    <span>${t("invite.link_valid_for", { time: VALID_FOR_LABEL[linkTimeFor(view, { folderId: folder.id })] })}</span>
    <button
      class="ui-btn-ghost min-h-11 bg-transparent px-0 text-left"
      type="button"
      aria-label=${copy("invite.change_what")}
      ?disabled=${isBlocked}
      @click=${onChange}
    >
      ${t("invite.change")}
    </button>
  </div>`;
}

/** Inviting a saved friend without a link: a button that opens the friend picker, or a note when every friend is in or invited. */
export function friendsRow(
  folder: FolderSummary,
  options: InviteSheetOptions,
): TemplateResult | typeof nothing {
  const { friends, memberIdentities } = options;
  if (Object.keys(friends).length === 0) return nothing;
  const invited = (folder.invitedFriends ?? []).map((f) => f.identity);
  const taken = [...memberIdentities, ...invited];
  const choices = friendChoices(
    Object.entries(friends).map(([identity, name]) => ({ identity, name })),
    taken,
  );
  if (choices.length === 0) {
    return html`<p class="py-3 text-sm text-muted">${t("invite.all_friends_in_or_invited")}</p>`;
  }
  return friendsRowButton(folder, { friends, taken });
}

function friendsRowButton(folder: FolderSummary, options: FriendPickerOptions): TemplateResult {
  function open() {
    openFriendPicker(folder, options);
  }
  return html`<button
    class="ui-btn-ghost flex min-h-11 w-full items-center justify-start bg-transparent px-0 text-left"
    @click=${open}
  >
    ${t("invite.add_a_friend")}
  </button>`;
}

interface FriendPickerOptions {
  friends: Record<string, string>;
  /** In the album already, or invited. */
  taken: string[];
}

/** Closes the invite sheet and opens the friend picker, which comes back here when it closes. */
export function openFriendPicker(folder: FolderSummary, options: FriendPickerOptions) {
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

/** Shows the QR code of the live link, or makes the link first. */
export function showQr(folder: FolderSummary, myName: string) {
  void madeLink(folder, myName);
  people.showInvitePart("qr");
}

/** What happens next, and who needs Justus open for it. A computer that takes requests answers for this phone. */
function openLine({ top, hasComputer }: SheetState) {
  if (top.kind !== "live") {
    return hasComputer
      ? nothing
      : html`<p class="text-sm text-muted">${t("invite.both_of_you_need_justus")}</p>`;
  }
  const bothOpen = hasComputer ? nothing : t("invite.you_both_need_justus_open");
  return html`<p class="text-sm text-muted">${t("invite.shows_in_people")} ${bothOpen}</p>`;
}

function linkPart(folder: FolderSummary, options: SheetPartOptions) {
  const { state } = options;
  const { view, now, top } = state;
  const links = activeLinks(folder, { view, now });
  return html`${wantsToJoinRow(options.requests)} ${inviteTopPart(top, { now })}
    <div class="flex flex-col gap-2" data-send-link>
      ${sendButtons(folder, options)} ${uncopiedLink(folder, options)}
    </div>
    ${openLine(state)}
    <div class="flex flex-col">${timeRow(folder, state)} ${friendsRow(folder, options)}</div>
    ${activeLinksPart(folder, { links, view, now, isAlone: options.isAlone })}`;
}

function timePart(folder: FolderSummary, { top, view, now }: SheetState) {
  if (top.kind !== "live")
    return newLinkTimePart({
      folderId: folder.id,
      validFor: linkTimeFor(view, { folderId: folder.id }),
    });
  const { endsAt } = top;
  function onPick(validFor: ValidFor) {
    const code = folder.invite?.code ?? "";
    inviteLink.makeLongerLink(folder.id, { code, validFor, sentBefore: endsAt });
    people.showInvitePart("link");
  }
  return longerTimePart({ endsAt, now, onPick });
}

/** The part on screen. The QR code of a link that ended or could not be made gives way to the link. */
function shownPart(part: InvitePart, { top, view }: SheetState): InvitePart {
  const hasCode = top.kind === "live" || view.state === "savingLinkTime";
  return part === "qr" && !hasCode ? "link" : part;
}

function titleOf(part: InvitePart, options: { name: string; top: InviteTop }): string {
  const { name, top } = options;
  if (part === "qr") return copy("invite.join_album", { name });
  if (part === "link") return copy("invite.sheet_title", { name });
  if (top.kind === "live") return copy("invite.make_valid_for_longer");
  return copy("invite.link_works_for");
}

function sheetBody(folder: FolderSummary, options: SheetPartOptions) {
  const { state } = options;
  const { top, hasComputer } = state;
  const part = shownPart(options.part ?? "link", state);
  function body() {
    if (part === "link") return linkPart(folder, options);
    if (part === "time") return timePart(folder, state);
    const link =
      top.kind === "live" ? inviteLinkFor(folder, options.myName, top.endsAt) : undefined;
    return qrCodePart({ link: link ?? undefined, hasComputer });
  }
  function close() {
    if (part === "link") people.closeInvite();
    else people.showInvitePart("link");
  }
  // A new part is a new heading, which takes the focus.
  return keyed(
    part,
    html`<div class="flex flex-col gap-4" data-invite-part=${part}>
      <h3
        class="line-clamp-2 text-base font-semibold text-fg outline-none [overflow-wrap:anywhere]"
        tabindex="-1"
        autofocus
        ${ref(focusHeading)}
      >
        ${titleOf(part, { name: folder.name, top })}
      </h3>
      ${body()}
      <div class="flex justify-end">
        <button class="ui-btn-ghost" type="button" data-dismiss @click=${close}>
          ${t("invite.close")}
        </button>
      </div>
    </div>`,
  );
}

function sheetState(folder: FolderSummary, view: InviteLinkView): SheetState {
  const now = Date.now();
  return {
    view,
    now,
    top: inviteTop(folder, { view, now }),
    isBlocked: view.state === "turningOff" || folder.invite?.code === view.offCode,
    hasComputer: folder.helper?.state === "ready",
  };
}

/** The Admin's invite sheet: the one link to send at the top, every active link at the bottom. Its time and its QR code take the sheet's place, and Close goes back. */
export function inviteSheet(folder: FolderSummary, options: InviteSheetOptions) {
  const canInvite = folder.role === "creator" && folder.invite !== undefined;
  if (options.part === undefined || !canInvite) return nothing;
  const body = watch(inviteLinkActor, (snapshot) =>
    sheetBody(folder, { ...options, state: sheetState(folder, inviteLinkViewOf(snapshot)) }),
  );
  return html`<dialog
    class="ui-sheet-dialog"
    aria-label=${copy("invite.invite_people")}
    ${ref(inviteModal)}
  >
    <div class="justus-sheet ui-sheet">${body}</div>
  </dialog>`;
}

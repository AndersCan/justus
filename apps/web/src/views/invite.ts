import { html, nothing } from "lit-html";
import type { FolderSummary, InvitedFriend, SyncStatus } from "@justus/core";
import { watch } from "@mantaq/lit";
import { join, joinActor, joinViewOf } from "../machines/sharing/join-request";
import { people, peopleActor, type peopleViewModel } from "../machines/people-machine";
import { friendlyError } from "../utils/friendly-error";
import { errorDetails } from "./error-details";
import { isStoreApp } from "../utils/is-store-app";
import { foldersActor } from "../machines/folders-machine";
import { syncActor } from "../machines/sync-machine";
import { liveLinkEnd } from "../utils/invite-state";
import { buildInviteLink, OWN_PROTOCOL, ownerShown } from "../utils/invite-link";
import { storeUrlFor } from "../utils/store-link";
import { inviteLink, inviteLinkActor, inviteLinkViewOf } from "../machines/sharing/invite-link";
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

/** Whether the link that ends at `endsAt` was made before somebody was removed. */
function isFromBeforeRemove(folder: FolderSummary, endsAt: number | undefined): boolean {
  const links = folder.invite?.links ?? [];
  return links.some((l) => l.endsAt === endsAt && l.beforeRemove === true);
}

interface MadeLink {
  link: string;
  expiresAt: number;
}

/** The link the sheet's top is about: the one that ends last. Without one it is made. One that is being made, a longer one included, is returned once its end time is saved. */
export async function madeLink(folder: FolderSummary, myName: string): Promise<MadeLink | null> {
  const before = inviteLinkViewOf(inviteLinkActor.snapshot());
  // The time just picked is the one to hand out, not the shorter link that still works meanwhile.
  const isSaving = before.state === "savingLinkTime" && before.folderId === folder.id;
  const live = isSaving ? undefined : liveLinkEnd(folder, { view: before, now: Date.now() });
  if (live !== undefined) {
    const link = inviteLinkFor(folder, myName, live);
    return link === null ? null : { link, expiresAt: live };
  }
  // The machine keeps the link it made last, also when that one is from before a Remove.
  if (isFromBeforeRemove(folder, before.expiresAt))
    inviteLink.makeNewLink(folder.id, folder.invite?.code ?? "");
  else if (!isSaving) inviteLink.createLink(folder.id, folder.invite?.code ?? "");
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
  if (made) await sendInviteMessage(folder, made);
}

interface CopyResult {
  isCopied: boolean;
  folderId: string;
  /** The end time of the link; names the link. */
  endsAt: number;
}

/** Says how a copy ended. A refused one shows the link as text in the invite sheet; trying again would be refused again. */
function tellCopyResult({ isCopied, folderId, endsAt }: CopyResult) {
  if (isCopied) {
    inviteLink.handedOut(folderId, { endsAt });
    people.linkCopied();
    toast(copy("invite.invite_link_copied"));
    return;
  }
  people.linkNotCopied(endsAt);
  const { invitePart } = peopleActor.snapshot().context;
  if (invitePart === undefined) toast(copy("invite.couldn_t_copy_the_invite_2"));
}

/** Shares the invite message, or copies the link where there is no menu or it failed. */
async function sendInviteMessage(folder: FolderSummary, made: MadeLink) {
  const { link, expiresAt: endsAt } = made;
  const text = copy("invite.ask_to_join_my_justus", { name: folder.name, link });
  if (isStoreApp()) {
    // Closing the sheet looks like sending from it; the Copy button is the fallback.
    await gateway.share.send(text);
    inviteLink.handedOut(folder.id, { endsAt });
    return;
  }
  if (typeof navigator.share === "function") {
    try {
      await navigator.share({ title: copy("invite.justus_album", { name: folder.name }), text });
      inviteLink.handedOut(folder.id, { endsAt });
      return;
    } catch (error) {
      // Closing the menu sends nothing and needs no word.
      if ((error as { name?: unknown } | null)?.name === "AbortError") return;
      // failed: fall through to copy
    }
  }
  const isCopied = await copyText(link);
  if (isCopied) inviteLink.handedOut(folder.id, { endsAt });
  toast(isCopied ? copy("invite.invite_link_copied") : copy("invite.couldn_t_copy_the_invite_2"));
}

/** A second tap while the first copy is still working does nothing. */
let copyWaiting = false;

/** Copies a link inside the tap and says so. A toast says it: the card redraws once the album lists its first link. */
export async function copyMadeLink(folder: FolderSummary, myName: string) {
  if (copyWaiting) return;
  copyWaiting = true;
  try {
    // The write starts inside the tap, before the end time is saved.
    const pending = madeLink(folder, myName);
    const isCopied = await copyWhenReady(pending.then((made) => made?.link ?? null));
    const made = await pending;
    if (made) tellCopyResult({ isCopied, folderId: folder.id, endsAt: made.expiresAt });
  } finally {
    copyWaiting = false;
  }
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
export function inviteButton(): HTMLElement | undefined {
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

interface InviteSectionOptions {
  admin: string;
  memberIdentities: string[];
  friends: Record<string, string>;
  busy: boolean;
  takeBackError?: ReturnType<typeof peopleViewModel>["takeBackError"];
}

/** Who is invited but not in yet. */
export function inviteSection(folder: FolderSummary, options: InviteSectionOptions) {
  const { memberIdentities, friends, busy, takeBackError } = options;
  if (folder.role !== "creator" || !folder.invite) return askAdminCard(folder, options);
  const waiting = waitingLine(folder.waitingFor);
  const waitingText = waiting
    ? html`<p class="text-sm text-muted" role="status">${waiting}</p>`
    : nothing;
  const invited = invitedList(folder, memberIdentities, friends, busy, takeBackError ?? null);
  const hasInvited = waiting !== null || invited !== nothing;
  if (!hasInvited) return nothing;
  return html`<section class="ui-card p-5">${waitingText} ${invited}</section>`;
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

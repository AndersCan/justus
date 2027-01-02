import { listRow } from "#design/components/list-row.ts";
import { html, nothing } from "lit-html";
import type { AskSummary, DeletedAlbum, OfferSummary } from "@justus/core";
import { watch } from "@mantaq/lit";
import { onOutput } from "@mantaq/sugar";
import { ref } from "lit-html/directives/ref.js";
import { repeat } from "lit-html/directives/repeat.js";
import {
  FOLDERS_STATES,
  folders,
  foldersActor,
  foldersViewModel,
} from "../machines/folders-machine";
import { SYNC_STATES, syncActor, syncViewModel } from "../machines/sync-machine";
import { JOIN_STATES, join, joinActor, joinViewOf } from "../machines/sharing/join-request";
import {
  requestStep,
  SEND_FAILED,
  type RequestStep,
  openAlbum,
} from "../machines/sharing/join-request-machine";
import { requests } from "../machines/requests-machine";
import { friendOffer, friendOfferActor } from "../machines/sharing/friend-offer";
import { invitePeopleLine } from "../utils/people";
import { friendsActor } from "../machines/friends-machine";
import { people } from "../machines/people-machine";
import {
  currentPage,
  isPeoplePage,
  onPageChange,
  open,
  type AppPage,
} from "../machines/router-machine";
import { lightboxActor, lightboxEvents } from "../machines/lightbox-machine";
import { onStateChange } from "../machines/actor-utils";
import { answerFriendLink } from "../machines/friend-link/friend-links";
import { parseFriendLink, withoutFriendLinks } from "../utils/friend-link";
import { albumShown, ownerShown, parseInviteLink } from "../utils/invite-link";
import { deletedNoticeText, noticeRow } from "./notices";
import { toast } from "./toast";
import { gateway } from "../gateway";

import { copy, t } from "../copy/copy";
// A friend's invite opens the album once the Admin's phone lets this phone in;
// until then the row waits. When the join could not go out, it says why.
onOutput(friendOfferActor, (e) => {
  if (e.type === "openAlbum") open(`/albums/${(e.payload as { folderId: string }).folderId}`);
  if (e.type === "couldNotJoin") {
    const { albumName, ownerName } = e.payload as { albumName: string; ownerName: string };
    toast(copy("albums.couldn_t_join_needs_justus", { albumName, ownerName }));
  }
});

/** User-facing role words (CONTEXT.md "User-facing words"). A pending join is
 * a Reader in code, but to the user it is a request still waiting. */
async function pasteKey(input: HTMLInputElement) {
  try {
    const text = (await navigator.clipboard.readText()).trim();
    if (text === "") {
      join.pasteFoundNothing();
      return;
    }
    // The box drops line breaks. That mends a link a mail broke in two, but would make one of two links.
    input.value = text.replace(/[\r\n](?=https:\/\/|justus:\/\/)/gi, " ");
    input.dispatchEvent(new InputEvent("input", { inputType: "insertFromPaste" }));
    // Paste is hidden now: the next step gets the focus, and starts by itself.
    if (hasInviteLink(input.value)) {
      const next = input.form?.querySelector<HTMLButtonElement>("[data-join-continue]");
      next?.focus();
      if (next?.disabled === false) askWithBox(input);
    }
  } catch {
    toast(copy("albums.couldn_t_read_the_clipboard"));
  }
}

// Refresh the request inbox when the album state turns over (a join or an
// approval can change pending requests). Push-driven refreshes are handled in
// handle-message.
let syncSeen = false;
onStateChange(syncActor, SYNC_STATES, () => {
  if (syncSeen) requests.refresh();
  syncSeen = true;
});

const changeVerbs = {
  archive: "archive",
  restore: "restore",
  leave: "leave",
  delete: "delete",
  dismiss: copy("albums.dismiss_the_notice_for"),
  dismissWhoLeft: copy("albums.dismiss_the_notice_for"),
  askToAdd: copy("albums.verb_ask_to_add"),
  keepAll: copy("albums.verb_change"),
  keepEach: copy("albums.verb_change"),
  cover: copy("albums.verb_change_cover"),
  computer: copy("albums.verb_change"),
  dismissWhoJoined: copy("albums.dismiss_the_notice_for"),
} as const;

/** The backend's code when a new phone leaves an album too soon: the lost one can still say no. */
const CANNOT_LEAVE_YET = "justus.photos/new-phone-cannot-delete-yet";

// Archive, restore, leave, delete and the Cover photo end with a toast; leaving the album page
// goes to the albums, in its place: Back must not lead to an album that is gone. A failure toasts and the album stays where it was.
onStateChange(foldersActor, FOLDERS_STATES, (next, prev) => {
  const { pendingChange: change, changeCode } = foldersActor.snapshot().context;
  if (!change) return;
  const { kind, name } = change;
  if (next === "couldNotChangeAlbum") {
    const action = changeVerbs[kind];
    toast(
      changeCode === CANNOT_LEAVE_YET
        ? copy("new_phone.cannot_yet", { name })
        : copy("albums.couldn_t_try_again", { action, name }),
    );
    return;
  }
  // The change stays in the context after it ended, so a plain reload must not say it again.
  if (next !== "showingAlbums" || prev !== "changingAlbum") return;
  if (change.kind === "archive") {
    const { folderId } = change;
    open("/albums", { replace: true });
    toast(copy("albums.archived", { name }), {
      action: { label: copy("albums.undo"), run: () => folders.restore(folderId, name) },
    });
  }
  if (kind === "restore") toast(copy("albums.is_back_in_your_albums", { name }));
  if (change.kind === "cover") {
    toast(change.cover === undefined ? copy("albums.cover_unset") : copy("albums.cover_set"));
  }
  if (change.kind === "leave") {
    open("/albums", { replace: true });
    toast(
      change.removed
        ? copy("albums.deleted_from_this_phone", { name })
        : copy("notices.you_left", { albumName: name }),
    );
  }
  if (kind === "delete") {
    open("/albums", { replace: true });
    toast(copy("albums.deleted", { name }));
  }
});

/** True when the open page is an album that was listed before and is in no list now. */
export function albumVanished(
  before: ReadonlySet<string>,
  listedNow: readonly string[],
  pageAlbumId: string | null,
): boolean {
  return pageAlbumId !== null && before.has(pageAlbumId) && !listedNow.includes(pageAlbumId);
}

// An album can disappear under an open page (the Admin deleted it); the person
// lands on the albums, where the notice explains. An open photo closes first, so that its entry
// leaves history and the albums take the album's own place: Back must not lead to an album that is gone.
let listedBefore = new Set<string>();
foldersActor.on("change", {
  fn: (snapshot) => {
    if (foldersViewModel(snapshot).state !== "showingAlbums") return;
    const { folders: shown, archived } = snapshot.context;
    const listedNow = [...shown, ...archived].map((f) => f.id);
    const page = currentPage();
    const pageAlbumId =
      page?.route === "photoAlbum" || page?.route === "album" ? page.params.id : null;
    const vanished = albumVanished(listedBefore, listedNow, pageAlbumId);
    listedBefore = new Set(listedNow);
    if (!vanished) return;
    lightboxActor.send(lightboxEvents.closed.create());
    open("/albums", { replace: true });
  },
});

/** Pages about one album (its photos, its people) make it the active album,
 * so presence, invite and requests describe the album on screen. */
function followRouteAlbum() {
  const page = currentPage();
  const id = page?.route === "photoAlbum" || page?.route === "album" ? page.params.id : null;
  const { activeId, folders: shown, archived } = foldersActor.snapshot().context;
  if (!id || id === activeId || !foldersViewModel(foldersActor.snapshot()).settled) return;
  const list = page?.route === "album" ? [...shown, ...archived] : shown;
  if (list.some((f) => f.id === id)) folders.switchTo(id);
}
onStateChange(foldersActor, FOLDERS_STATES, followRouteAlbum);

// Leaving an album's People page forgets its error and closes its invite sheet, so neither shows on
// another album. The join-request inbox is kept fresh on the sharing pages, also when the app starts
// on one (reload, opening an address).
function followPagePeople(page: AppPage | undefined, old: AppPage | undefined) {
  if (old?.route === "album" && !isPeoplePage(old.params.id)) people.leavePage(old.params.id);
  if (page?.route === "album" || page?.route === "sharing") requests.refresh();
  followRouteAlbum();
}
onPageChange(followPagePeople);
followPagePeople(currentPage(), undefined);

type FoldersViewModel = ReturnType<typeof foldersViewModel>;

/** One notice per deleted album, newest first, until dismissed: the Admin deleted it, or you did and phones still have it. */
export function deletedNotices(view: FoldersViewModel) {
  const newestFirst: DeletedAlbum[] = [...view.deleted].reverse();
  return html`${repeat(
    newestFirst,
    (d) => d.id,
    (d) =>
      noticeRow("notice:" + d.id, deletedNoticeText(d), d.name, !view.canChange, () =>
        folders.dismissNotice(d.id, d.name),
      ),
  )}`;
}

function pendingAskLabel(ask: AskSummary): string {
  const owner = ownerShown(ask.ownerName, "mid");
  const labels: Record<RequestStep, string> = {
    adminToAccept: copy("albums.waiting_for_to_accept", { owner }),
    youToUpdate: copy("albums.update_justus_to_send"),
    gettingAlbum: copy("albums.getting_the_album_from", { owner }),
    cannotOpen: copy("albums.couldn_t_join"),
  };
  return labels[requestStep(ask)];
}

export function askRow(ask: AskSummary) {
  const title =
    albumShown(ask.albumName, { linkAlbum: ask.linkAlbum }) ||
    copy("albums.album_you_asked_to_join");
  const label =
    ask.status === "declined"
      ? copy("albums.not_accepted")
      : ask.status === "linkOff"
        ? copy("albums.link_no_longer_works")
        : pendingAskLabel(ask);
  const onItsWay = ask.accepted === "gettingAlbum";
  const tone = isWaiting(ask) && !onItsWay ? "warning" : "neutral";
  const row = listRow({
    title,
    subtitle: label,
    tone,
    label: `${label}: ${title}`,
    onClick: () => join.reopenRequest(ask),
    chevron: true,
  });
  const motionKey = "ask:" + ask.code;
  return html`<li class="rounded-surface bg-surface" data-motion-key=${motionKey}>${row}</li>`;
}

/** The row leaves with its button, so focus moves to the page's title, which stays. */
function declineInvite(offer: OfferSummary) {
  document.querySelector<HTMLElement>("[data-sharing-title]")?.focus();
  void gateway.declineOffer(offer.code, offer.owner);
}

/** Takes the Join back: the card asks again. */
function cancelJoin(offer: OfferSummary) {
  document.querySelector<HTMLElement>("[data-sharing-title]")?.focus();
  void gateway.cancelAsk(offer.code).then(() => folders.refresh());
}

export function offerRow(offer: OfferSummary) {
  return watch(friendsActor, (f) => {
    const owner = f.context.friends[offer.owner] ?? offer.ownerName;
    const others = invitePeopleLine(offer, f.context.friends);
    const peopleRow = others
      ? html`<span class="mt-1 block break-words text-sm text-fg" data-invite-people
          >${others}</span
        >`
      : nothing;
    const declineLabel = copy("albums.decline_invite_label", {
      owner,
      albumName: offer.albumName,
    });
    function decline() {
      declineInvite(offer);
    }
    function cancel() {
      cancelJoin(offer);
    }
    return watch(friendOfferActor, (s) => {
      const joining = s.path[0] === "joiningFriendsAlbum";
      const current = (s.payload as { offer?: OfferSummary } | undefined)?.offer;
      const busy = joining && current?.code === offer.code && current.owner === offer.owner;
      const isWaiting = offer.asked === true && !busy;
      const restingText = isWaiting
        ? copy("friend_link.waiting_for", { name: owner })
        : copy("albums.invited_you", { owner });
      const statusText = busy
        ? copy("albums.joining", { albumName: offer.albumName })
        : restingText;
      const subtitle = html`${statusText}${peopleRow}`;
      const cancelButton = html`<button class="ui-btn-ghost" @click=${cancel}>
        ${t("invite.cancel_request")}
      </button>`;
      const answerButtons = html`<span class="flex flex-wrap justify-end gap-2">
        <button
          class="ui-btn-primary"
          ?disabled=${joining}
          aria-label=${copy("albums.join", { albumName: offer.albumName })}
          @click=${() => friendOffer.join(offer)}
        >
          ${t("albums.join_2")}
        </button>
        <button
          class="ui-btn-ghost"
          aria-label=${declineLabel}
          ?disabled=${joining}
          @click=${decline}
        >
          ${t("albums.decline_invite")}
        </button>
      </span>`;
      const trailing = isWaiting ? cancelButton : answerButtons;
      const row = listRow({ title: offer.albumName, subtitle, trailing });
      const motionKey = "invite:" + offerKey(offer);
      return html`<li class="rounded-surface bg-surface" data-motion-key=${motionKey}>${row}</li>`;
    });
  });
}

export function offerKey(offer: OfferSummary) {
  return `${offer.code}|${offer.owner}`;
}

/** True when the pasted text is an invite link or a friend link: then "Join" is the next step, not Create album. */
export function hasInviteLink(text: string): boolean {
  return parseFriendLink(text) !== undefined || parseInviteLink(text).kind === "invite";
}

/** The one filled button on a join card: Join once an invite is in the box, else Create album once the album name has text, else Paste. */
export function mainAction(
  invite: boolean,
  naming: boolean,
): "askToJoin" | "createAlbum" | "paste" {
  if (invite) return "askToJoin";
  return naming ? "createAlbum" : "paste";
}

/** Gives the main action's button the filled style inside `scope` and quiets the rest. Only the join button that helps shows: Join while an invite is in the box, Paste while the box is empty, holds other text or its link was refused. The start screen's scope holds Create; on the Join tab the form alone is the scope. */
export function applyPrimaryButtons(scope: ParentNode) {
  const link = scope.querySelector<HTMLInputElement>("[data-join-input]");
  const name = scope.querySelector<HTMLInputElement>("[data-album-name]");
  const isRefused = link?.dataset.refused === "true";
  const invite = !isRefused && hasInviteLink(link?.value ?? "");
  const action = mainAction(invite, (name?.value.trim() ?? "") !== "");
  const style = (el: Element | null, primary: boolean) => {
    el?.classList.toggle("ui-btn-primary", primary);
    el?.classList.toggle("ui-btn-ghost", !primary);
  };
  const paste = scope.querySelector("[data-paste]");
  // While someone waits for your answer, Paste stays grey: answering the request is the next step.
  const requestWaits =
    link?.closest("[data-join-box]")?.hasAttribute("data-request-waits") ?? false;
  style(paste, action === "paste" && !requestWaits);
  paste?.classList.toggle("hidden", invite);
  const pasteStep = link?.closest("[data-join-box]")?.querySelector("[data-paste-step]");
  pasteStep?.classList.toggle("hidden", invite);
  const ask = scope.querySelector("[data-join-continue]");
  style(ask, action === "askToJoin");
  ask?.classList.toggle("hidden", !invite);
  const create = scope.querySelector("[data-create-album]");
  if (action === "createAlbum") {
    create?.setAttribute("variant", "brand");
    create?.removeAttribute("appearance");
  } else {
    create?.setAttribute("variant", "neutral");
    create?.setAttribute("appearance", "outlined");
  }
}

/** The paste box, its buttons and the problem line. One template for every join state. The first-paint classes are static, so lit never rewrites what `applyPrimaryButtons` sets. */
function joinForm(joinable: boolean, busy: boolean) {
  return watch(joinActor, (s) => {
    const { state, error } = joinViewOf(s);
    const checking = state === "checkingPastedLink";
    const steps = state === "showingHowToCopy" ? copySteps() : nothing;
    const problem =
      state === "showingLinkProblem"
        ? html`<p class="mt-1 text-xs text-danger-fg" role="alert">${error}</p>`
        : nothing;
    return html`<form
        class="flex flex-col gap-2 sm:flex-row"
        @submit=${(e: SubmitEvent) => {
          e.preventDefault();
          const input = (e.target as HTMLFormElement).querySelector("input") as HTMLInputElement;
          askWithBox(input);
        }}
      >
        <div class="min-w-0 flex-1">
          <input
            class="ui-input w-full"
            data-join-input
            placeholder=${copy("albums.paste_the_invite_link")}
            aria-label=${copy("albums.invite_link")}
            spellcheck="false"
            autocapitalize="none"
            autocomplete="off"
            autocorrect="off"
            ?readonly=${checking}
            @input=${linkTyped}
            @keydown=${linkKeyPressed}
          />
          ${problem}
        </div>
        <div class="flex gap-2">
          <button
            class="ui-btn-primary flex-1"
            data-paste
            type="button"
            aria-label=${copy("albums.paste_from_clipboard")}
            @click=${(e: Event) => {
              const form = (e.currentTarget as HTMLButtonElement).closest("form");
              const input = form?.querySelector("input");
              if (input) void pasteKey(input as HTMLInputElement);
            }}
          >
            ${t("albums.paste")}
          </button>
          <button
            class="ui-btn-ghost hidden flex-1"
            data-join-continue
            type="submit"
            ?disabled=${busy || !joinable}
            aria-disabled=${checking ? "true" : "false"}
          >
            ${checking ? t("albums.checking_the_link") : t("albums.ask_to_join")}
          </button>
        </div>
      </form>
      <div role="status" data-copy-steps>
        ${steps}
      </div>`;
  });
}

function applyBoxButtons(input: HTMLInputElement) {
  const scope = input.closest("[data-invite-scope]") ?? input.form;
  if (scope) applyPrimaryButtons(scope);
}

/** Marks the paste box whose text was just refused: asking with it can only fail again. A box holding text nobody asked with is left alone. */
function markRefusedLinks(root: ParentNode) {
  for (const input of root.querySelectorAll<HTMLInputElement>("[data-join-input]")) {
    if (input.value !== input.dataset.asked) continue;
    input.dataset.refused = "true";
    applyBoxButtons(input);
  }
}

function askWithBox(input: HTMLInputElement) {
  const friendLink = parseFriendLink(input.value);
  if (friendLink !== undefined) {
    // An invite link beside it stays, for the next tap.
    const rest = withoutFriendLinks(input.value);
    input.value = parseInviteLink(rest).kind === "invite" ? rest : "";
    applyBoxButtons(input);
    answerFriendLink.follow(friendLink);
    return;
  }
  input.dataset.asked = input.value;
  join.askWithPastedLink(input.value);
}

/** Typing or pasting in the link box moves the filled button, then tells the machine the box changed. Pasted text that is no invite link says so at once; typed text only on Enter, as it may not be done. */
function linkTyped(event: Event) {
  const input = event.currentTarget as HTMLInputElement;
  delete input.dataset.refused;
  applyBoxButtons(input);
  join.linkEdited();
  const isPasted = event instanceof InputEvent && event.inputType === "insertFromPaste";
  const isOtherText = input.value.trim() !== "" && !hasInviteLink(input.value);
  if (isPasted && isOtherText) askWithBox(input);
}

/** Steps for copying the link from the chat, shown under the paste box when nothing is copied yet. Help, not an error. */
function copySteps() {
  return html`<div class="mt-2 text-sm text-fg">
    <p>${t("albums.copy_the_link_first")}</p>
    <ol class="mt-1 list-decimal space-y-1 ps-5">
      <li>${t("albums.in_your_chat_find_your")}</li>
      <li>${t("albums.press_and_hold_the_message")}</li>
      <li>${t("albums.come_back_here_and_tap")}</li>
    </ol>
  </div>`;
}

/** Enter on text that is no invite link says so. The browser sends nothing by itself then: a form whose only submit button is hidden does not submit. */
function linkKeyPressed(event: KeyboardEvent) {
  const input = event.currentTarget as HTMLInputElement;
  const isOtherText = input.value.trim() !== "" && !hasInviteLink(input.value);
  if (event.key !== "Enter" || !isOtherText) return;
  event.preventDefault();
  askWithBox(input);
}

/** Empties every paste box once the request is on its way. */
export function clearPasteBoxes(root: ParentNode) {
  for (const input of root.querySelectorAll<HTMLInputElement>("[data-join-input]")) {
    input.value = "";
    input.dispatchEvent(new Event("input"));
  }
}

onStateChange(joinActor, JOIN_STATES, (next) => {
  // The link was used: its request is on this phone.
  if (next === "waitingToJoin") clearPasteBoxes(document);
  const { error } = joinViewOf(joinActor.snapshot());
  if (next === "showingLinkProblem" && error !== SEND_FAILED) markRefusedLinks(document);
});

/** The link was used, or a request was accepted: its album opens. */
onOutput(joinActor, (output) => {
  if (output.type === openAlbum.type) clearPasteBoxes(document);
});

/** Whether an answer can still bring the album: not once the album let you in and this phone could not open it. */
export function isWaiting(ask: AskSummary): boolean {
  return ask.status === "waiting" && requestStep(ask) !== "cannotOpen";
}

/** Requests that ended without the album: nobody has to wait for them. */
export function deadLinkSection(asks: readonly AskSummary[]) {
  if (asks.length === 0) return nothing;
  return html`<section data-motion-key="section:dead" aria-labelledby="couldn-t-join">
    <h2 id="couldn-t-join" class="ui-label mb-2">${t("albums.couldn_t_join")}</h2>
    <ul class="space-y-3">
      ${repeat(asks, (ask) => ask.code, askRow)}
    </ul>
  </section>`;
}

/** Requests of this phone, shown on the start screen and on Photos: those that wait for an answer, then those that could not join. */
export function pendingAsks() {
  return watch(foldersActor, ({ context: { asks } }) => {
    const waiting = asks.filter(isWaiting);
    const dead = asks.filter(
      (ask) =>
        (ask.status === "linkOff" && !ask.closed) || (ask.status === "waiting" && !isWaiting(ask)),
    );
    if (waiting.length === 0) return deadLinkSection(dead);
    return html`<section aria-label=${copy("albums.waiting_to_join")}>
      <h2 class="ui-label mb-2">${t("albums.waiting_to_join")}</h2>
      <ul class="space-y-3">
        ${repeat(
          waiting,
          (a) => a.code,
          (a) => askRow(a),
        )}
      </ul>
    </section>
    ${deadLinkSection(dead)}`;
  });
}

/** The start screen's card: paste an invite to ask into someone's album. */
export function joinPanel() {
  return html`
    <section class="ui-card p-5">
      <h2 class="ui-label mb-1">${t("albums.join_with_an_invite_link")}</h2>
      ${joinBox()}
    </section>
  `;
}

interface JoinBoxOptions {
  /** Someone waits for your answer, so Paste stays grey. */
  requestWaits?: boolean;
}

/** Applies the box's buttons once the box is drawn with its current `data-request-waits`. */
function applyBoxButtonsIn(box: Element | undefined) {
  const input = box?.querySelector("[data-join-input]");
  if (input instanceof HTMLInputElement) applyBoxButtons(input);
}

/** What an invite link is, and the box to paste it in. */
export function joinBox(options: JoinBoxOptions = {}) {
  const requestWaits = options.requestWaits ?? false;
  return watch(syncActor, (s) => {
    const syncVm = syncViewModel(s);
    // The join path does not use the sync machine, so "Join" stays on while the album check runs.
    const joinable = syncVm.settled || syncVm.state === "checkingAlbum";
    // A new function each render makes lit call it again, so the buttons follow `requestWaits`.
    // Deferred: on first mount the ref runs before the join form is drawn.
    function applyButtons(box?: Element) {
      queueMicrotask(() => applyBoxButtonsIn(box));
    }
    return html`<div data-join-box ?data-request-waits=${requestWaits} ${ref(applyButtons)}>
      <p class="mb-3 text-sm text-fg">
        <span data-paste-step>${t("albums.your_friend_sends_the_invite")}</span>
        ${t("albums.your_friend_sees_your_name")}
      </p>
      ${joinForm(joinable, syncVm.busy)}
    </div>`;
  });
}

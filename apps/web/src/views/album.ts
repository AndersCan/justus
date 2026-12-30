import type { InviteLinkSummary, JoinRequest, Photo } from "@justus/core";
import { arrivalFocusWithin } from "./arrival-focus";
import { renderAlbumFull } from "./album-full.ts";
import { presenceDot } from "#design/components/presence-dot.ts";
import { html, nothing, type TemplateResult } from "lit-html";
import { repeat } from "lit-html/directives/repeat.js";
import { watch } from "@mantaq/lit";
import { onOutput } from "@mantaq/sugar";
import { blocksActor, isBlocked } from "../machines/blocks-machine";
import { friends, friendsActor } from "../machines/friends-machine";
import { folders } from "../machines/folders-machine";
import { presenceClockActor } from "../machines/presence-clock-machine";
import {
  people,
  peopleActor,
  type PeopleChange,
  peopleViewModel,
} from "../machines/people-machine";
import {
  acceptAllKeys,
  type AcceptedBatch,
  allAccepted,
  answerSent,
  declineHeld,
  declineNotSent,
  isAcceptedBatch,
  requestCancelledBeforeAnswer,
  requests,
  requestsActor,
  isSharingOn,
  requestsViewModel,
} from "../machines/requests-machine";
import { galleryActor, galleryViewModel } from "../machines/gallery-machine";
import { flags, flagsActor, flagsList, flagsSheetOpen } from "../machines/flags-machine";
import { reportsSheet } from "./reports-sheet.ts";
import { isAlbumOpen, isPeoplePage, onPageChange } from "../machines/router-machine";
import { sync, syncActor, syncViewModel } from "../machines/sync-machine";
import { nameKey, nameList, requestsHint, withLetIn, type Person } from "../utils/people";
import { leaverHolders, memberKeeps } from "../utils/holders";
import { countItems, itemsText } from "../utils/items-text";
import { photosInScope } from "../utils/photo-scope";
import { formatRelative, linkEndText, linkMadeAtText, linkMadeText } from "../utils/time";
import { personBadge } from "./person-badge";
import { roleLabel } from "./album-rows";
import { backToAlbum } from "./back-links";
import { alertIfComputerUnreachable } from "./computer-alert";
import { confirmAction } from "./confirm";
import { errorBanner } from "./error-banner";
import { addedLeavesLine, lastKnownPhotos, lostOriginalsLines, oneLine } from "./lost-originals";
import { adminName, inviteSection } from "./invite";
import { copyText } from "./share-text";
import { inviteSheet } from "./invite-sheet";
import { albumNotice } from "./notices";
import { originalsLine } from "./originals";
import { peoplePageButton } from "./people-page-button";
import { addFriendSheetView } from "./add-friend-sheet";
import { type AlbumPart, friendSheetView, rememberFocus, SHEET_ROW } from "./friend-sheet";
import { acceptAllSheetView } from "./accept-all-sheet";
import { addByCodeProblem, addByCodeSection } from "./add-by-code.ts";
import { toast } from "./toast";
import { gridMotion } from "./grid-motion";
import { answersLine } from "./answers-line.ts";
import { computerSwitch } from "./computer-switch.ts";
import { isKnownIn } from "../utils/computer-choice.ts";
import { switchTrack } from "./switch-track.ts";

import { copy, t } from "../copy/copy";
import { isOnlyLookedAt } from "../utils/only-looked-at";
type PeopleVm = ReturnType<typeof peopleViewModel>;
type Status = NonNullable<ReturnType<typeof syncViewModel>["status"]>;

const memberNames = new Map<string, string>();
const removedPeople = new Map<
  string,
  {
    name: string;
    album: string;
    albumId: string;
    /** The row read as connected when the Admin tapped Remove; the toast says so. */
    connected: boolean;
  }
>();

function tellMadeViewer(key: string) {
  const name = memberNames.get(key);
  toast(name ? copy("album.is_a_viewer_now", { name }) : copy("album.they_re_a_viewer_now"));
  memberNames.delete(key);
}

function tellRemoved(key: string) {
  const removed = removedPeople.get(key);
  removedPeople.delete(key);
  if (!removed) return;
  const text = removed.connected
    ? copy("album.no_longer_in_phone_on", { name: removed.name, album: removed.album })
    : copy("album.no_longer_in_phone_off", { name: removed.name, album: removed.album });
  toast(text);
  const { name, albumId } = removed;
  alertIfComputerUnreachable([albumId], { removed: { name, keys: [key] } });
}

onOutput(peopleActor, (e) => {
  if (e.type !== "PEOPLE_CHANGED") return;
  const change = e.payload as PeopleChange;
  if (change.kind === "remove") tellRemoved(change.memberKey);
  if (change.kind === "makeViewer") tellMadeViewer(change.memberKey);
  if (change.kind === "letAdd") {
    toast(copy("album.can_add_photos_now", { name: change.name || copy("album.they") }));
  }
  if (change.kind === "takeBackInvite") {
    const { name } = change;
    toast(
      name ? copy("invite.took_back_name_s_invite", { name }) : copy("invite.took_back_the_invite"),
    );
  }
});

/** The toast when Decline is tapped: who was declined, with Undo until it closes. */
export function declinedToast(requesterName: string): string {
  return requesterName && requesterName !== copy("requests.they")
    ? copy("album.declined", { requesterName })
    : copy("album.declined_unnamed");
}

/** The one toast after Accept all: how many are in, and what they can do. */
export function acceptAllToast(batch: AcceptedBatch): string {
  const { count, role } = batch;
  if (role === "member") {
    return count === 1
      ? copy("album.1_person_is_in_and_can_add_photos")
      : copy("album.people_are_in_and_can_add_photos", { count });
  }
  return count === 1
    ? copy("album.1_person_is_in_as")
    : copy("album.people_are_in_as_viewers", { count });
}

type SentAnswer = ReturnType<typeof answerSent.create>["payload"];

/** The toast after one Accept: who is in, by your own name for a friend. */
function isInToast(answer: SentAnswer): string {
  const saved = friendsActor.snapshot().context.friends;
  const name = saved[answer.requesterIdentity ?? ""] ?? answer.requesterName;
  if (name === "" || name === copy("requests.they")) {
    return acceptAllToast({ count: 1, role: answer.role, folderId: answer.folderId });
  }
  return copy("album.name_is_in", { name });
}

/** Accept takes the tapped button away: focus goes to those still asking, else to the way back to the album. */
function focusAfterAccept(folderId: string): void {
  const isFocusLost = document.activeElement === document.body;
  if (!isPeoplePage(folderId) || !isFocusLost) return;
  const stillAsking = document.querySelector<HTMLElement>("[data-requests-heading]");
  const next = stillAsking ?? document.querySelector<HTMLElement>("[data-back-link]");
  next?.focus({ preventScroll: true });
}

onOutput(requestsActor, (e) => {
  if (e.type === allAccepted.type && isAcceptedBatch(e.payload)) {
    toast(acceptAllToast(e.payload));
    alertIfComputerUnreachable([e.payload.folderId]);
    return;
  }
  if (e.type === declineHeld.type) {
    const { folderId, requesterKey, requestedAt, requesterName } = e.payload as {
      folderId: string;
      requesterKey: string;
      requestedAt: number;
      requesterName: string;
    };
    toast(declinedToast(requesterName), {
      action: {
        label: copy("albums.undo"),
        run: () => requests.undoDecline(folderId, requesterKey),
      },
      onClose: () => void requests.sendDecline(folderId, requesterKey, requestedAt),
    });
    return;
  }
  if (e.type === declineNotSent.type) {
    const { requesterName } = e.payload as { requesterName: string };
    toast(
      copy("album.couldn_t_send_your_no", {
        requesterName: requesterName || copy("requests.them"),
      }),
    );
    return;
  }
  if (e.type === requestCancelledBeforeAnswer.type) {
    const { requesterName } = e.payload as { requesterName: string };
    toast(copy("album.cancelled_this_request", { requesterName }));
    return;
  }
  if (!answerSent.is(e)) return;
  const answer = e.payload;
  // It does not name the album, so on another page it would say who is in the wrong one.
  if (isAlbumOpen(answer.folderId)) toast(isInToast(answer));
  alertIfComputerUnreachable([answer.folderId]);
  // The card is still on the page here.
  setTimeout(() => focusAfterAccept(answer.folderId));
});

interface DropLineOptions {
  /** The phones drop the photos the next time they connect, not now. */
  later: boolean;
  who: readonly Pick<Person, "name">[];
  /** How many photos Ben added: "it" for one, "them" for more. */
  added: number;
}

/** One sentence of the Remove sheet's third line: the phones in `who` drop the photos Ben added. */
function dropLine(options: DropLineOptions): string {
  const { later, who, added } = options;
  if (who.length === 0) return "";
  // Two phones with one name would read "Sam's and Sam's": a count tells them apart, as the holders line does.
  const distinct = new Set(who.map((p) => nameKey(p.name))).size === who.length;
  const list = distinct ? nameList(who.map((p) => `${oneLine(p.name)}'s`)) : String(who.length);
  return later
    ? copy("album.remove_others_drop_later", { list, n: who.length, k: added })
    : copy("album.remove_others_drop_now", { list, n: who.length, k: added });
}

interface RemoveDetailOptions {
  /** The person being removed, as their Members row shows them. */
  person: Pick<Person, "key" | "name">;
  /** This album's photos on this phone; undefined while the photo list is not loaded. */
  photos: readonly Photo[] | undefined;
  /** What was last read of them, also while the list is read again. */
  lastKnown?: readonly Photo[];
  people: readonly Pick<Person, "key" | "name" | "you" | "connected">[];
}

/** What the Remove sheet says, one line per phone group joined by \n: first which originals nobody can get after it, then what the person's phone keeps, whether the photos they added leave this phone, and which other phones drop them now or the next time they connect. */
export function removeDetail(options: RemoveDetailOptions): string {
  const { person, photos, people, lastKnown = photos ?? [] } = options;
  // A name comes from another phone: collapse whitespace so it cannot add a line.
  const name = oneLine(person.name);
  const own = photos?.filter((p) => p.member?.key === person.key) ?? [];
  const keeps = photos === undefined ? undefined : memberKeeps(photos, person.key);
  const ownCopies = own.filter(({ original }) => original === undefined);
  const kept = keeps?.kind === "known" ? [...keeps.photos, ...ownCopies] : undefined;
  const line1 =
    kept === undefined
      ? copy("album.remove_phone_keeps_unknown", { name })
      : kept.length === 0
        ? copy("album.remove_phone_keeps_none", { name })
        : copy("album.remove_phone_keeps", { name, count: itemsText(countItems(kept)) });
  const line2 =
    photos === undefined
      ? copy("album.remove_added_leave_now_unknown", { name })
      : addedLeavesLine(photos, person);
  const holders = leaverHolders(own);
  const named =
    holders.kind !== "known"
      ? []
      : people.filter((p) => !p.you && p.key !== person.key && holders.keys.has(p.key));
  const connected = named.filter((p) => p.connected);
  const away = named.filter((p) => !p.connected);
  const now = dropLine({ later: false, who: connected, added: own.length });
  const later = dropLine({ later: true, who: away, added: own.length });
  const line3 = now !== "" && later !== "" ? `${now} ${later}` : now + later;
  const lines = [line1];
  if (line2 !== "") lines.push(line2);
  if (line3 !== "") lines.push(line3);
  return [...lostOriginalsLines(lastKnown, person), ...lines].join("\n");
}

/** Under a Viewer's line: their ask to add photos, waiting, or put away by the Admin. */
function askLine(member: PeopleVm["people"][number]) {
  const { key, name, ask } = member;
  if (ask === undefined) return undefined;
  const text =
    ask === "asking"
      ? t("album.row_asked_to_add", { name })
      : t("album.row_ask_put_away", { name });
  return html`<p class="text-xs text-muted" data-row-ask=${key}>${text}</p>`;
}

function memberLine(p: PeopleVm["people"][number]) {
  switch (p.role) {
    case "admin":
      return html`<p class="text-xs text-muted">${t("member.role_admin")}</p>`;
    case "collaborator":
      return html`<p class="text-xs text-muted">${t("member.role_collaborator")}</p>`;
    case "viewer":
      return html`<p class="text-xs text-muted">${t("member.role_viewer")}</p>`;
    case "waiting":
      return html`<p class="text-xs text-muted">${t("member.waiting_for_admin")}</p>`;
  }
}

interface MemberWordsOptions {
  isBlocked: boolean;
}

/** Beside a person's badge: their name, whether they are connected and what they may do. Of somebody you blocked it says that instead. */
function memberWords(p: PeopleVm["people"][number], options: MemberWordsOptions) {
  const dot = presenceDot({
    tone: p.connected ? "success" : "neutral",
    label: p.presence,
    size: "md",
    class: "shrink-0",
  });
  const marks = html`${p.you ? null : p.showPresence ? html`<span aria-hidden="true">${dot}</span>` : dot}
    ${p.friend ? html`<span class="shrink-0 text-xs font-normal text-muted">${t("album.friend")}</span>` : null}`;
  const presence = p.showPresence
    ? html`<p class="text-xs text-muted" data-member-presence>${p.presence}</p>`
    : null;
  const lines = options.isBlocked
    ? html`<p class="text-xs text-muted" data-row-blocked>${t("album.blocked")}</p>
        ${askLine(p)}`
    : html`${memberLine(p)}${askLine(p)}${presence}`;
  return html`<div class="min-w-0 flex-1">
      <p class="flex min-w-0 items-center gap-1.5 text-sm font-medium text-fg">
        <span class="truncate">${p.name}${p.you ? copy("album.you") : ""}</span>
        ${options.isBlocked ? nothing : marks}
      </p>
      ${lines}
      ${
        p.clash
          ? html`<p class="truncate text-xs font-semibold text-warn-fg">
              ${t("album.not_your_friend", { clash: p.clash })}
            </p>`
          : null
      }
      ${
        p.friend && p.ownName !== p.name
          ? html`<p class="truncate text-xs text-muted">${p.ownName}</p>`
          : null
      }
    </div>`;
}

function memberRow(vm: PeopleVm, p: PeopleVm["people"][number]) {
  const identity = p.identity;
  const tappable = p.tappable && !p.you && identity !== undefined;
  const words = watch(blocksActor, (blocked) =>
    memberWords(p, {
      isBlocked: !p.you && identity !== undefined && isBlocked(blocked, identity),
    }),
  );
  const badge = personBadge({
    name: p.name,
    color: p.color,
    memberKey: p.key,
    identity,
    isYou: p.you,
  });
  const body = html`${badge} ${words}`;
  const controls = memberControls(vm, p);
  // Someone who asked to add photos is answered in the row. The rest is in the person's sheet, or in the row of someone without one.
  const isAsking = p.ask === "asking";
  const answer = isAsking ? html`${controls?.adding} ${controls?.notNow}` : nothing;
  const rowControls = tappable
    ? answer
    : html`${controls?.adding} ${controls?.notNow} ${controls?.remove}`;
  const hasRowControls = controls !== undefined && (isAsking || !tappable);
  const rowControlsLine = hasRowControls
    ? html`<div class="mt-2 flex flex-wrap gap-2 pl-12">${rowControls}</div>`
    : nothing;
  function openPerson(event: Event) {
    if (identity === undefined || !(event.currentTarget instanceof HTMLElement)) return;
    rememberFocus(event.currentTarget);
    friends.open({ identity, ownName: p.ownName, joinedAs: p.joinedAs });
  }
  const line = tappable
    ? html`<button
        class="flex min-h-11 w-full min-w-0 items-center gap-3 text-left"
        data-person-open
        @click=${openPerson}
      >
        ${body}
        <span class="shrink-0 text-muted" aria-hidden="true">›</span>
      </button>`
    : html`<div class="flex min-w-0 items-center gap-3">${body}</div>`;
  return html`<li
    class="py-2 outline-none"
    data-motion-key=${p.key}
    data-member-key=${p.key}
    tabindex="-1"
  >
    ${line} ${rowControlsLine}
  </li>`;
}

type Member = PeopleVm["people"][number];

const MEMBER_BUTTON =
  "ui-btn-ghost min-w-0 flex-1 basis-40 justify-start text-left [overflow-wrap:anywhere]";

/** What the Admin can do with one person in the album; undefined when nothing. Each closes the person's sheet first, so its answer or error shows on the page. */
function memberActions(page: PeopleVm, person: Member) {
  const { folder } = page;
  const isOther = !person.you && !person.admin;
  const canChange = page.isAdmin && isOther;
  if (!folder || !canChange) return undefined;
  const { key, name } = person;
  const folderId = folder.id;
  function letAdd() {
    friends.close();
    people.letViewerAddPhotos(folderId, key, name);
  }
  async function stopAdding() {
    friends.close();
    const ok = await confirmAction({
      title: copy("album.make_a_viewer_2", { name }),
      detail: copy("album.keeps_seeing_every_photo_but", { name }),
      confirmLabel: copy("album.make_viewer"),
      cancelLabel: copy("album.keep_as_collaborator"),
    });
    if (!ok || !isPeoplePage(folderId)) return;
    memberNames.set(key, name);
    people.makeViewer(folderId, key);
  }
  async function remove() {
    friends.close();
    const { settled, photos } = galleryViewModel(galleryActor.snapshot(), null);
    const inAlbum = settled ? photosInScope(photos, { kind: "album", id: folderId }) : undefined;
    const ok = await confirmAction({
      title: copy("album.remove", { name }),
      detail: removeDetail({
        person,
        photos: inAlbum,
        lastKnown: lastKnownPhotos(folderId),
        people: page.people,
      }),
      confirmLabel: copy("album.remove_2"),
      tone: "danger",
    });
    if (!ok || !isPeoplePage(folderId)) return;
    removedPeople.set(key, {
      name,
      album: folder?.name ?? "",
      albumId: folderId,
      connected: person.connected,
    });
    people.remove(folderId, key);
  }
  /** The sheet stays open: its switch moves once the change is saved. */
  function toggleSharing() {
    people.setSharing({ folderId, memberKey: key, isOn: person.isSharingOff === true });
  }
  return { toggleAdding: person.viewer ? letAdd : stopAdding, toggleSharing, remove };
}

/** The Admin's buttons in the row of someone who has no sheet, or who is asking. */
function memberControls(page: PeopleVm, person: Member) {
  const actions = memberActions(page, person);
  if (!actions) return undefined;
  const { name } = person;
  const label = person.viewer
    ? t("album.let_add_photos", { name })
    : t("album.make_a_viewer", { name });
  return {
    adding: html`<button
      class=${MEMBER_BUTTON}
      ?disabled=${page.busy}
      @click=${actions.toggleAdding}
    >
      ${label}
    </button>`,
    notNow: notNowButton(page, person),
    remove: html`<button
      class="${MEMBER_BUTTON} text-danger-fg"
      ?disabled=${page.busy}
      @click=${actions.remove}
    >
      ${t("album.remove_name", { name })}
    </button>`,
  };
}

interface SharingSwitchOptions {
  isOn: boolean;
  /** Only an album of originals lets anybody save or share what others added. */
  isOriginals: boolean;
  busy: boolean;
  onToggle: () => void;
}

/** The Admin's switch for one person: whether they may save and share what others added. */
function sharingSwitch(options: SharingSwitchOptions): TemplateResult {
  const { isOn, isOriginals, busy, onToggle } = options;
  const checked = isOn ? "true" : "false";
  return html`<button
    class=${SHEET_ROW}
    type="button"
    role="switch"
    aria-checked=${checked}
    data-person-sharing
    ?disabled=${busy}
    @click=${onToggle}
  >
    <span>${isOriginals ? t("sharing.can_share") : t("sharing.can_take_screenshots")}</span>
    ${switchTrack(isOn)}
  </button>`;
}

interface SharingFailureOptions {
  memberKey: string;
  onRetry: () => void;
}

/** Under the switch: this person's Sharing did not change. Nothing otherwise. */
function sharingFailure(page: PeopleVm, options: SharingFailureOptions) {
  const { sharingNotChanged: failed } = page;
  if (failed?.memberKey !== options.memberKey) return nothing;
  const whatFailed = copy("error.couldn_t_change_what_they_can_do");
  return errorBanner(failed.message, { whatFailed, onRetry: options.onRetry });
}

/** What this album adds to the sheet of one of its people. */
function albumPartOf(page: PeopleVm, person: Member): AlbumPart {
  const { key: memberKey, color } = person;
  const album = page.folder?.name ?? "";
  const actions = memberActions(page, person);
  if (!actions) {
    const role = memberLine(person) ?? nothing;
    return {
      memberKey,
      color,
      role,
      adding: nothing,
      sharing: nothing,
      computer: nothing,
      remove: nothing,
    };
  }
  const canAdd = !person.viewer;
  const checked = canAdd ? "true" : "false";
  const adding = html`<button
    class=${SHEET_ROW}
    type="button"
    role="switch"
    aria-checked=${checked}
    data-person-adding
    ?disabled=${page.busy}
    @click=${actions.toggleAdding}
  >
    <span>${t("member.role_collaborator")}</span>
    ${switchTrack(canAdd)}
  </button>`;
  const sharing = html`${sharingSwitch({
    isOn: person.isSharingOff !== true,
    isOriginals: page.folder?.kind !== undefined,
    busy: page.busy,
    onToggle: actions.toggleSharing,
  })}
  ${sharingFailure(page, { memberKey, onRetry: actions.toggleSharing })}`;
  const remove = html`<button
    class="${SHEET_ROW} text-danger-fg"
    type="button"
    data-person-remove
    ?disabled=${page.busy}
    @click=${actions.remove}
  >
    ${t("album.remove_from", { album })}
  </button>`;
  const computer = canAdd ? computerPart(page, person) : nothing;
  return { memberKey, color, role: nothing, adding, sharing, computer, remove };
}

/** Nothing until this phone has read who the person is: the choice is saved by identity. */
function computerPart(page: PeopleVm, person: Member) {
  const { identity, name } = person;
  if (identity === undefined || !page.folder) return nothing;
  if (!isKnownIn(page.folder, { identity })) return nothing;
  return computerSwitch({ identity, name });
}

function notNowButton(page: PeopleVm, person: Member) {
  const { key, name, ask, askedAt } = person;
  const { folder } = page;
  if (ask !== "asking" || askedAt === undefined || !folder) return nothing;
  const folderId = folder.id;
  const asked = { memberKey: key, askedAt, name };
  function putAway() {
    people.putAskAway(folderId, asked);
  }
  return html`<button
    class=${MEMBER_BUTTON}
    data-row-not-now=${key}
    ?disabled=${page.busy}
    @click=${putAway}
  >
    ${t("invite.not_now")}
  </button>`;
}

interface InviteRequest {
  folderId: string;
  requesterKey: string;
}

function requestKey(request: InviteRequest) {
  return `request:${request.folderId}/${request.requesterKey}`;
}

interface InviteAcceptOptions {
  busy: boolean;
  label: string;
  onClick: () => void;
  buttonClass: string;
}

function inviteAccept(options: InviteAcceptOptions) {
  return html`<button
    class=${options.buttonClass}
    ?disabled=${options.busy}
    @click=${options.onClick}
  >
    ${options.label}
  </button>`;
}

/** "Asked 5 min ago", when the request came in. */
function askedLine(r: PeopleVm["requests"][number]): TemplateResult {
  return t("album.asked", { when: formatRelative(r.requestedAt) });
}

/** "You removed Bo this morning", or "Ada removed Bo on 12 Nov" when an earlier Admin did it. */
function removedLine(removed: { name: string; at: number; by?: string }): TemplateResult {
  const when = linkMadeText(removed.at);
  return removed.by === undefined
    ? t("album.removed_by_you", { name: removed.name, when })
    : t("album.removed_by", { by: removed.by, name: removed.name, when });
}

/** Who is asking: name, Friend tag, removed earlier, warning, real name, when, six words and declined earlier. The card and the sheet share it. */
export function requestIdentity(r: PeopleVm["requests"][number], joining: TemplateResult | null) {
  return html` <p class="text-sm text-fg">
      <span class="font-semibold"><bdi>${r.name}</bdi></span>
      ${joining}${
        r.friend ? html`<span class="ml-1 text-xs text-muted">${t("album.friend")}</span>` : null
      }
    </p>
    ${r.removedEarlier ? html`<p class="text-xs font-semibold text-warn-fg">${removedLine(r.removedEarlier)}</p>` : null}
    ${r.sameNameIn ? html`<p class="text-xs font-semibold text-warn-fg">${t("album.same_name_in", { name: r.name, folderName: r.folderName, presence: r.sameNameIn })}</p>` : null}
    ${r.clash ? html`<p class="text-xs font-semibold text-warn-fg">${t("album.not_your_friend", { clash: r.clash })}</p>` : null}
    ${
      r.friend && r.requesterName !== r.name
        ? html`<p class="text-xs text-muted"><bdi>${r.requesterName}</bdi></p>`
        : null
    }
    <p class="mt-1 text-xs text-muted">${askedLine(r)}</p>
    ${
      r.checkCode
        ? html`<p class="mt-2 text-xs text-muted">
            ${t("album.check_code")}
            <span class="block break-words text-lg font-semibold text-fg">${r.checkCode}</span>
          </p>`
        : null
    }
    ${r.declinedEarlier ? html`<p class="mt-1 text-xs font-semibold text-warn-fg">${t("album.declined_earlier")}</p>` : null}`;
}

/**
 * Under the six words: for a name clash, why to be careful; otherwise to ask for the words.
 * Nothing without words.
 */
function checkSentence(r: PeopleVm["requests"][number]) {
  if (!r.checkCode) return null;
  const sentence = r.clash
    ? t("people.someone_not_in_your_friends")
    : t("album.ask_for_the_words", { name: r.name });
  return html`<p class="mt-1 text-xs text-muted">${sentence}</p>`;
}

/** With several people asking every card is equal, so no Accept is coloured: a page has one main button at most. */
function acceptClass(askers: number) {
  return askers === 1 ? "ui-btn-primary" : "ui-btn-ghost";
}

function requestRow(
  r: PeopleVm["requests"][number],
  busy = false,
  failure: string | null = null,
  askers = 1,
  sharing: Pick<SharingSwitchOptions, "isOn" | "isOriginals">,
) {
  const { folderId, requesterKey } = r;
  const accept = (role: "reader" | "member") => () =>
    requests.accept(r.folderId, r.requesterKey, role, r.requesterIdentity);
  const notAnswered = copy("gallery.ask_put_away_failed", {
    name: r.requesterName || copy("requests.them"),
  });
  return html`<li class="ui-request-card" data-motion-key=${requestKey(r)}>
    ${requestIdentity(r, t("album.wants_to_join", { folderName: r.folderName }))}
    ${checkSentence(r)}
    ${sharingSwitch({
      ...sharing,
      busy,
      onToggle: () => requests.setSharing({ folderId, requesterKey, isOn: !sharing.isOn }),
    })}
    ${
      r.viaInvite
        ? html`<div class="mt-2 flex flex-col gap-2">
            ${inviteAccept({
              busy,
              label: copy("album.accept_as_viewer"),
              onClick: accept("reader"),
              buttonClass: `${acceptClass(askers)} w-full`,
            })}
            ${inviteAccept({
              busy,
              label: copy("album.accept_as_collaborator"),
              onClick: accept("member"),
              buttonClass: "ui-btn-ghost w-full",
            })}
            <button
              class="ui-btn-ghost w-full"
              ?disabled=${busy}
              @click=${() => requests.holdDecline(r.folderId, r.requesterKey)}
            >
              ${t("album.decline")}
            </button>
          </div>`
        : html`<div class="mt-2 flex gap-2">
            <button
              class="ui-btn-ghost flex-1"
              ?disabled=${busy}
              @click=${() => requests.holdDecline(r.folderId, r.requesterKey)}
            >
              ${t("album.decline")}
            </button>
            <button class="${acceptClass(askers)} flex-1" ?disabled=${busy} @click=${accept("member")}>
              ${t("album.accept")}
            </button>
          </div>`
    }
    ${failure ? html`<div class="mt-2">${errorBanner(failure, { whatFailed: notAnswered, onRetry: () => requests.retry() })}</div>` : null}
  </li>`;
}

interface AcceptAllButtons {
  folderId: string;
  requesterKeys: string[];
  /** The identity each row showed when the sheet was opened. */
  askedBy: Record<string, string | undefined>;
  /** An answer is under way, so a tap now would be dropped. */
  busy: boolean;
}

/** Accept all as Viewers and as Collaborators: each opens the sheet that names everyone first. */
function acceptAllButtons(options: AcceptAllButtons): TemplateResult {
  const { folderId, requesterKeys, askedBy, busy } = options;
  const count = requesterKeys.length;
  function acceptAllAsViewers() {
    requests.acceptAll({ folderId, requesterKeys, role: "reader", askedBy });
  }
  function acceptAllAsCollaborators() {
    requests.acceptAll({ folderId, requesterKeys, role: "member", askedBy });
  }
  return html`<div class="mt-2 flex flex-wrap gap-x-4 gap-y-1">
    <button
      class="ui-link disabled:pointer-events-none disabled:opacity-50"
      data-accept-all="reader"
      ?disabled=${busy}
      @click=${acceptAllAsViewers}
    >
      ${t("album.accept_all_as_viewers", { count })}
    </button>
    <button
      class="ui-link disabled:pointer-events-none disabled:opacity-50"
      data-accept-all="member"
      ?disabled=${busy}
      @click=${acceptAllAsCollaborators}
    >
      ${t("album.accept_all_as_collaborators", { count })}
    </button>
  </div>`;
}

function requestsSection(vm: PeopleVm, id: string, reqVm: ReturnType<typeof requestsViewModel>) {
  if (vm.requests.length === 0) return null;
  const keys = acceptAllKeys(vm.requests, id);
  const hint = requestsHint(vm.requests);
  const acceptAllRow =
    keys.length >= 2
      ? acceptAllButtons({
          folderId: id,
          requesterKeys: keys,
          askedBy: Object.fromEntries(
            vm.requests
              .filter((r) => r.folderId === id)
              .map((r) => [r.requesterKey, r.requesterIdentity]),
          ),
          busy: reqVm.responding,
        })
      : nothing;
  return html`<section
    class="ui-card-warning p-5"
    data-motion-key="section:requests"
  >
    <h2 class="ui-label mb-3 outline-none" tabindex="-1" data-requests-heading>
      ${t("album.asking_to_join")}
    </h2>
    ${hint !== "" ? html`<p class="mb-3 text-xs text-muted">${hint}</p>` : null}
    <ul class="space-y-2" ${gridMotion({ keys: vm.requests.map(requestKey), settle: id })}>
      ${repeat(vm.requests, requestKey, (r) =>
        requestRow(
          r,
          reqVm.responding,
          reqVm.failedAnswer?.folderId === r.folderId &&
            reqVm.failedAnswer.requesterKey === r.requesterKey
            ? reqVm.error
            : null,
          vm.requests.length,
          { isOn: isSharingOn(reqVm, r), isOriginals: vm.folder?.kind !== undefined },
        ),
      )}
    </ul>
    ${acceptAllRow}
  </section>`;
}

interface DeclinedLinesOptions {
  id: string;
  reqVm: ReturnType<typeof requestsViewModel>;
  links: InviteLinkSummary[];
}

/** Whom the Admin declined in this album: "Declined Ben" while Undo is open, then the kept line with its time and, while the asker's link is listed, that they can ask again. */
function declinedLines(options: DeclinedLinesOptions) {
  const { id, reqVm, links } = options;
  const held = reqVm.heldDeclines.filter((r) => r.folderId === id);
  const kept = reqVm.declined.filter((d) => d.folderId === id);
  if (held.length === 0 && kept.length === 0) return undefined;
  const now = Date.now();
  const heldLines = held.map(heldDeclineLine);
  const keptLines = kept.map((declined) => keptDeclineLine({ declined, links, now }));
  return html`<div class="px-1 text-sm text-fg" data-declined-line>${heldLines} ${keptLines}</div>`;
}

function heldDeclineLine(request: JoinRequest) {
  return html`<p>${declinedToast(request.requesterName)}</p>`;
}

interface KeptDeclineLineOptions {
  declined: ReturnType<typeof requestsViewModel>["declined"][number];
  links: InviteLinkSummary[];
  now: number;
}

function keptDeclineLine(options: KeptDeclineLineOptions) {
  const { declined, links, now } = options;
  const requesterName = declined.requesterName || copy("requests.them");
  const when = linkMadeAtText(declined.declinedAt, now);
  const link = links.find((candidate) => candidate.endsAt === declined.linkEnd);
  const canAskAgain = link
    ? html`<p>${t("album.declined_can_ask_again", { end: linkEndText(link.endsAt, now) })}</p>`
    : nothing;
  return html`<p>${t("album.declined_at", { requesterName, when })}</p>
    ${canAskAgain}`;
}

function membersSection(vm: PeopleVm, id: string) {
  const notChanged = vm.isRemoveFailed
    ? copy("error.couldn_t_remove_them")
    : copy("error.couldn_t_change_what_they_can_do");
  return html`<section class="ui-card p-5" data-motion-key="section:members">
    <h2 class="ui-label">${t("album.members")}</h2>
    ${errorBanner(vm.error, { whatFailed: notChanged })}
    <ul
      class="divide-y divide-line"
      ${gridMotion({ keys: vm.people.map((p) => p.key), settle: id })}
    >
      ${repeat(
        vm.people,
        (p) => p.key,
        (p) => memberRow(vm, p),
      )}
    </ul>
  </section>`;
}

// A hypercore key is a read capability: whoever holds it can download and
// read that drive. The discovery key is a hash of it, only good for finding
// peers on the network.
function keyRow(name: string, value: string, about: string, secret = false) {
  return html`<div class="space-y-1">
    <dt class="text-sm text-fg">${name}</dt>
    <dd class="ml-0 text-sm">${about}</dd>
    ${
      secret && value
        ? html`<dd class="ml-0">${secretValue(name, value)}</dd>`
        : html`<dd class="ml-0 break-all font-mono">${value || "—"}</dd>`
    }
  </div>`;
}

const eyeIcon = (off: boolean, cls: string) => html`<svg
  class=${cls}
  width="16"
  height="16"
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="2"
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
>
  <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
  <circle cx="12" cy="12" r="3" />
  ${off ? html`<path d="M3 3l18 18" />` : ""}
</svg>`;

// Hidden until asked, so the key isn't on screen for a screenshot or an
// onlooker. One checkbox toggle drives it via `group-has-[:checked]:`, not
// app state.
function secretValue(name: string, value: string) {
  return html`<div class="group flex items-start gap-2">
    <span class="min-w-0 flex-1 font-mono group-has-[:checked]:hidden">••••••••••••••••</span>
    <span class="hidden min-w-0 flex-1 select-all break-all font-mono group-has-[:checked]:block"
      >${value}</span
    >
    <label
      class="inline-flex shrink-0 cursor-pointer items-center rounded-md p-1 text-fg hover:bg-subtle has-[:focus-visible]:outline has-[:focus-visible]:outline-2"
    >
      <input
        type="checkbox"
        class="sr-only"
        aria-label=${copy("album.show", { name: name.toLowerCase() })}
      />
      ${eyeIcon(true, "group-has-[:checked]:hidden")}
      ${eyeIcon(false, "hidden group-has-[:checked]:block")}
    </label>
  </div>`;
}

interface CopyCodeOptions {
  code: string;
}

/** Copies the phone code. When the phone refuses, the code is uncovered so it can be selected by hand. */
async function copyPhoneCode(event: Event, options: CopyCodeOptions) {
  const { currentTarget } = event;
  if (!(currentTarget instanceof HTMLElement)) return;
  const eye = currentTarget.closest("[data-phone-code]")?.querySelector("input");
  if (await copyText(options.code)) {
    toast(copy("album.phone_code_copied"));
    return;
  }
  if (eye) eye.checked = true;
  toast(copy("logs.couldn_t_copy_select_and"));
}

/** This phone's code, to be added to another album by it. It stands before the codes that are only for troubleshooting. */
function phoneCodePart(code: string) {
  function copyCode(event: Event) {
    void copyPhoneCode(event, { code });
  }
  const coveredCode = code ? secretValue(copy("album.your_drive_key"), code) : "—";
  const copyButton = code
    ? html`<button class="ui-btn-ghost mt-3 w-full sm:w-auto" @click=${copyCode}>
        ${t("invite.copy")}
      </button>`
    : nothing;
  return html`<section class="mt-5 text-sm" data-phone-code>
    <h3 class="font-semibold text-fg">${t("album.your_drive_key")}</h3>
    <p class="mb-3 mt-1">${t("album.send_your_phone_code")}</p>
    ${coveredCode} ${copyButton}
  </section>`;
}

function advancedSection(syncVm: ReturnType<typeof syncViewModel>, status: Status) {
  const driveKey = status.folder.driveKey || status.driveKey;
  // No phone connects in an album from an old version, and nobody is let in.
  const isOld = status.folder.notice?.kind === "oldVersion";
  const connected = isOld
    ? nothing
    : html`<dt class="text-muted">${t("album.peers_reachable")}</dt>
        <dd>${status.peers}</dd>`;
  const phoneCode = isOld ? nothing : phoneCodePart(driveKey);
  // Somebody's own computer is not one of the people.
  const memberCount = status.members.length - (status.folder.keptForPerson ? 1 : 0);
  return html`<details class="text-xs text-muted" data-motion-key="section:advanced">
    <summary class="ui-label ui-fold">${t("album.advanced")}</summary>
    <dl class="mt-3 grid grid-cols-2 gap-y-2 text-sm">
      ${connected}
      <dt class="text-muted">${t("album.photos_2")}</dt>
      <dd>${status.photos}</dd>
      <dt class="text-muted">${t("gallery.invite_members")}</dt>
      <dd>${memberCount}</dd>
    </dl>
    ${phoneCode}
    <h3 class="mt-6 text-sm font-semibold text-fg">
      ${t("album.technical_keys_for_troubleshooting_do")}
    </h3>
    <p class="mt-1 text-sm">${t("album.share_a_code_with_a_helper")}</p>
    <dl class="mt-3 space-y-4">
      ${keyRow(
        copy("album.discovery_key"),
        status.discoveryKey,
        copy("album.a_one_way_fingerprint_of"),
      )}
    </dl>
    <h3 class="mt-5 text-sm font-semibold text-danger-fg">${t("album.secret")}</h3>
    <p class="mt-1 text-sm">${t("album.anyone_with_one_of_these")}</p>
    <dl class="mt-3 space-y-4">
      ${keyRow(
        copy("album.share_key"),
        status.folder.shareKey,
        copy("album.the_album_s_invite_it"),
        true,
      )}
    </dl>
    ${addByCodeSection(syncVm, status)}
  </details>`;
}

function albumBody(
  id: string,
  vm: PeopleVm,
  syncVm: ReturnType<typeof syncViewModel>,
  friends: Record<string, string>,
  reqVm: ReturnType<typeof requestsViewModel>,
) {
  const { status, state, settled, error, fatal } = syncVm;
  const showingThisAlbum = status?.folder.id === id;
  const needsReports = vm.isAdmin && showingThisAlbum && reportsLoadedFor !== id;
  if (needsReports) {
    reportsLoadedFor = id;
    flags.load(id);
  }
  const back = backToAlbum(id);
  if (!status || status.folder.id !== id) {
    return html`<div class="max-w-2xl space-y-4">
      ${back}
      ${
        settled || state === "couldNotCheckAlbum" || fatal
          ? html`<p class="text-fg">${t("album.this_album_isn_t_showing")}</p>
              <button class="ui-btn-primary" @click=${() => folders.switchTo(id)}>
                ${t("album.open_album")}
              </button>`
          : html`<p class="text-muted">${t("album.loading")}</p>`
      }
    </div>`;
  }
  const pageError = addByCodeProblem(syncVm) ? null : error;
  const removed = isOnlyLookedAt(status.folder);
  const inviteLinks = status.folder.invite?.links ?? [];
  const isWaiting = !removed && status.folder.pending;
  const waitingLabel = isWaiting ? roleLabel(status.folder.role, true) : undefined;
  const kindLine = isWaiting || removed ? nothing : originalsLine(status.folder);
  function albumPart(identity: string) {
    const person = vm.people.find((member) => member.identity === identity);
    return person ? albumPartOf(vm, person) : undefined;
  }
  const memberIdentities = status.members.flatMap((m) => (m.identity ? [m.identity] : []));
  const isOnlyYou = vm.people.length === 1;
  const isAlone = isOnlyYou && vm.requests.length === 0;
  return html`<div
    class="contents"
    ${gridMotion({ keys: vm.requests.map(requestKey), settle: id })}
    ${arrivalFocusWithin(id)}
  >
    ${renderAlbumFull({
      back,
      title: t("album.people_title"),
      role: waitingLabel,
      action: peoplePageButton(status.folder, { isAlone }),
      about: html`${albumNotice(status.folder.notice, status.folder.name)}${kindLine}`,
      problem: html`${errorBanner(pageError, {
        whatFailed: copy("error.couldn_t_open_that_album"),
        onRetry: state === "couldNotCheckAlbum" && !fatal ? () => sync.refresh() : undefined,
        onReload: fatal ? () => window.location.reload() : undefined,
      })}`,
      requests: html`${requestsSection(vm, id, reqVm)}${answersLine([status.folder], { friends })}${declinedLines({ id, reqVm, links: inviteLinks })}${reportsRow(vm)}`,
      invite: html`<div data-motion-key="section:invite">
        ${inviteSection(status.folder, {
          admin: adminName(status),
          memberIdentities,
          friends,
          busy: vm.busy,
          takeBackError: vm.takeBackError,
        })}
        ${inviteSheet(status.folder, {
          part: vm.invitePart,
          myName: status.name,
          uncopiedEndsAt: vm.uncopiedEndsAt,
          memberIdentities,
          friends,
          requests: vm.requests,
          isAlone: isOnlyYou,
        })}
      </div>`,
      members: html`${removed ? null : membersSection(vm, id)}`,
      advanced: html`${advancedSection(syncVm, status)}`,
      sheets: html`${friendSheetView({ albumPart })} ${addFriendSheetView()}
      ${acceptAllSheetView(vm.requests, id, reqVm.acceptAllSheet)}
      ${watch(flagsActor, reportsSheetSlot)}`,
    })}
  </div>`;
}

/** The album whose reports were last asked for, so opening it again does not re-read them on every render. */
let reportsLoadedFor: string | undefined;

function openReports() {
  flags.openSheet();
}

/** The Admin's Reports row: the count of open reports, hidden at 0 and for everyone else. */
function reportsRow(peopleVm: PeopleVm) {
  if (!peopleVm.isAdmin) return nothing;
  return watch(flagsActor, () => {
    const count = flagsList().length;
    if (count === 0) return nothing;
    return html`<button
      class="ui-btn-ghost mt-3 inline-flex items-center gap-2"
      data-reports-row
      @click=${openReports}
    >
      <span>${t("album.reports")}</span>
      <span class="tabular-nums">${count}</span>
    </button>`;
  });
}

function reportsSheetSlot() {
  return flagsSheetOpen() ? reportsSheet() : nothing;
}

/** Leaving the page with the Accept all sheet open closes it, so no other album is left with disabled buttons. */
onPageChange(() => {
  reportsLoadedFor = undefined;
  requests.forgetLetIn();
  if (requests.state() === "confirmingAcceptAll") requests.cancelAcceptAll();
});

export function albumView(id: string) {
  return watch(peopleActor, (ps) =>
    watch(syncActor, (ss) =>
      watch(requestsActor, (rs) =>
        watch(friendsActor, (fs) =>
          watch(presenceClockActor, (pc) => {
            const syncVm = syncViewModel(ss);
            const requestsVm = requestsViewModel(rs);
            const vm = peopleViewModel(ps, {
              status: withLetIn(syncVm.status, requestsVm),
              requests: rs.context.requests,
              friends: fs.context.friends,
              presence: pc.context,
            });
            return albumBody(id, vm, syncVm, fs.context.friends, requestsVm);
          }),
        ),
      ),
    ),
  );
}

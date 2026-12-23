import type { FolderSummary, InviteLinkSummary, JoinRequest, Photo } from "@justus/core";
import { arrivalFocusWithin } from "./arrival-focus";
import { renderAlbumFull } from "./album-full.ts";
import { presenceDot } from "#design/components/presence-dot.ts";
import { html, nothing, type TemplateResult } from "lit-html";
import { repeat } from "lit-html/directives/repeat.js";
import { ref } from "lit-html/directives/ref.js";
import { keyed } from "lit-html/directives/keyed.js";
import { watch } from "@mantaq/lit";
import { blocksActor } from "../machines/blocks-machine";
import { onOutput } from "@mantaq/sugar";
import { friends, friendsActor } from "../machines/friends-machine";
import { folders, foldersActor, foldersViewModel } from "../machines/folders-machine";
import { presenceClockActor } from "../machines/presence-clock-machine";
import { people, peopleActor, peopleViewModel } from "../machines/people-machine";
import {
  acceptAllKeys,
  type AcceptedBatch,
  acceptedPersonLeft,
  allAccepted,
  answerSent,
  declineHeld,
  declineNotSent,
  isAcceptedBatch,
  requestCancelledBeforeAnswer,
  requests,
  requestsActor,
  requestsViewModel,
} from "../machines/requests-machine";
import { galleryActor, galleryViewModel } from "../machines/gallery-machine";
import { flags, flagsActor, flagsList, flagsSheetOpen } from "../machines/flags-machine";
import { reportsSheet } from "./reports-sheet.ts";
import { onPageChange, open } from "../machines/router-machine";
import { inviteLink } from "../machines/sharing/invite-link";
import { sync, syncActor, syncViewModel } from "../machines/sync-machine";
import { friendlyError } from "../utils/friendly-error";
import { nameKey, nameList, requestRowOf, requestsHint, type Person } from "../utils/people";
import {
  leaverHolders,
  memberKeeps,
  memberHoldings,
  memberPhotosLine,
  type MemberHolding,
} from "../utils/holders";
import { photosInScope } from "../utils/photo-scope";
import { formatRelative, linkEndText, linkMadeAtText, linkMadeText } from "../utils/time";
import { linkKindOf } from "../machines/sharing/invite-link-machine";
import { linkName } from "../utils/link-name";
import { memberBadge } from "./avatar";
import { roleLabel } from "./albums";
import { confirmAction } from "./confirm";
import { chooseNewAdmin } from "./hand-over-sheet";
import { errorBanner } from "./error-banner";
import { adminName, copyInviteLink, invitePanel } from "./invite";
import { albumNotice } from "./notices";
import { addFriendSheetView } from "./add-friend-sheet";
import { albumFromAlbum } from "../machines/sharing/album-from-album";
import { albumFromAlbumSheetView, peopleToAsk } from "./album-from-album-sheet";
import { friendSheetView, rememberFocus } from "./friend-sheet";
import { acceptAllSheetView } from "./accept-all-sheet";
import { toast } from "./toast";
import { addVideos, pickerInput, startAdd } from "./photo-picker";
import { addVideosButton, videoReadingLine } from "./video-add-rows";
import { planAdd } from "../utils/add-photos";
import { gridMotion } from "./grid-motion";

import { copy, t } from "../copy/copy";
/** What the Leave sheet says: for a Collaborator, how many photos they added, who loses them now or when their phone connects, and which no other phone has. */
export function leaveDetail(input: {
  role: "member" | "reader";
  adminName: string;
  /** This phone's own photos in the album; undefined while the photo list is not loaded. */
  mine: readonly Photo[] | undefined;
  people: readonly Pick<Person, "key" | "name" | "you" | "admin" | "connected">[];
}): string {
  const { adminName, mine, people } = input;
  if (input.role === "reader") return copy("album.it_disappears_from_this_phone_2", { adminName });
  const comeBack = copy("album.leave_come_back", { adminName });
  if (mine === undefined) return copy("album.it_disappears_from_this_phone", { adminName });
  if (mine.length === 0) return copy("album.leave_no_photos_added") + comeBack;
  const k = mine.length;
  const count = photoCount(k);
  const base =
    copy("album.leave_takes_your_photos", { count }) +
    copy("album.leave_photos_removed_everywhere", { count });
  const holders = leaverHolders(mine);
  if (holders.kind === "unknown") return base + comeBack;
  const named = people.filter((p) => !p.you && holders.keys.has(p.key));
  const now = named.filter((p) => p.admin && p.connected).map((p) => p.name);
  const later = named.filter((p) => !(p.admin && p.connected)).map((p) => p.name);
  const nowSays =
    now.length === 0
      ? ""
      : copy("album.leave_lose_them_now", { list: nameList(now), n: now.length, k });
  const laterSays =
    later.length === 0
      ? ""
      : copy("album.leave_lose_them_when_they_connect", {
          list: nameList(later),
          n: later.length,
          k,
        });
  const only =
    holders.sole === 0
      ? ""
      : copy("album.leave_only_on_your_phone", {
          count: photoCount(holders.sole),
          n: holders.sole,
        });
  return base + nowSays + laterSays + only + comeBack;
}

const photoCount = (n: number) => (n === 1 ? copy("album.1_photo") : copy("album.photos", { n }));

/** The delete sheet: with others it names who loses the album now and who when their phone connects; alone it is just this phone. "Now" only for an open connection, so a phone closed seconds ago is never "now". */
interface DeleteSheetOptions {
  name: string;
  photos: number;
  others: readonly Pick<Person, "name" | "connectionOpen">[];
}

export function deleteSheet(options: DeleteSheetOptions) {
  const { name, photos, others } = options;
  const count = photoCount(photos);
  if (others.length === 0) {
    return {
      title: copy("album.delete", { name }),
      detail: copy("album.the_album_and_its_are", { count }),
    };
  }
  const now: string[] = [];
  const later: string[] = [];
  for (const member of others) (member.connectionOpen ? now : later).push(member.name);
  return {
    title: copy("album.delete_for_everyone", { name }),
    detail: copy("album.the_album_and_its_including", {
      count,
      now:
        now.length === 0 ? "" : copy("album.lose_it_now", { list: nameList(now), n: now.length }),
      later:
        later.length === 0
          ? ""
          : copy("album.lose_it_when_they_connect", { list: nameList(later), n: later.length }),
    }),
  };
}

/** The dialog for a person the Admin removed: it deletes the album from this phone. */
export function removedDeleteSheet(name: string, adminName: string) {
  return {
    title: copy("album.delete_from_this_phone_title", { name }),
    detail: copy("album.you_re_no_longer_in_this", { adminName }),
    confirmLabel: copy("album.delete_2"),
  };
}

/** The ••• menu entries by role: everyone archives; the Admin deletes, others leave. */
export function albumMenuItems(
  role: "creator" | "member" | "reader",
  pending: boolean,
  removed = false,
  handover: { handing: boolean; collaborators: number } = { handing: false, collaborators: 0 },
  archived = false,
  name = "",
  others = 0,
): {
  value: "archive" | "leave" | "delete" | "restore" | "newAlbum";
  label: string;
  hint?: string;
  danger: boolean;
}[] {
  if (archived) return [{ value: "restore", label: copy("albums.restore_2"), danger: false }];
  const archive = {
    value: "archive",
    label: copy("album.archive"),
    hint: copy("album.archive_hint", { name }),
    danger: false,
  } as const;
  if (pending) return [archive];
  const newAlbum = {
    value: "newAlbum",
    label: copy("album_from_album.menu"),
    danger: false,
  } as const;
  const starts = others > 0 && !removed ? [archive, newAlbum] : [archive];
  if (role === "creator") {
    if (handover.handing) return [archive];
    const del = { value: "delete", label: copy("album.delete_album"), danger: true } as const;
    if (handover.collaborators === 0) return [...starts, del];
    return [...starts, { value: "leave", label: copy("album.leave_album"), danger: false }, del];
  }
  if (removed)
    return [archive, { value: "leave", label: copy("album.delete_from_this_phone"), danger: true }];
  return [...starts, { value: "leave", label: copy("album.leave_album"), danger: true }];
}

/** The people an Admin can hand the album to: Collaborators other than themselves. */
export function handOverChoices(people: readonly Person[]): Person[] {
  return people.filter((p) => p.role === "collaborator" && !p.you && !p.admin);
}

export async function handOverAlbum(status: Status, people: readonly Person[]) {
  const { id, name } = status.folder;
  const choices = handOverChoices(people);
  const key =
    choices.length > 1
      ? await chooseNewAdmin(
          name,
          choices.map((c) => ({ key: c.key, name: c.name })),
        )
      : (choices[0]?.key ?? null);
  const chosen = choices.find((c) => c.key === key);
  if (!chosen) return;
  await confirmHandOver({ id, name }, chosen);
}

/** Ask Ada to confirm, then hand the album to this person. */
export async function confirmHandOver(
  folder: { id: string; name: string },
  person: Pick<Person, "key" | "name">,
) {
  const ok = await confirmAction({
    title: copy("album.hand_over_title", { album: folder.name, name: person.name }),
    detail: copy("album.hand_over_detail", { album: folder.name, name: person.name }),
    cancelLabel: copy("album.hand_over_stay"),
    confirmLabel: copy("album.hand_over_confirm"),
    tone: "danger",
  });
  if (ok) folders.handOver(folder.id, folder.name, person.key, person.name);
}

/** Restore redraws the page; the new More options button is not focusable at once, so retry for a few seconds. */
let refocusMenuUntil = 0;
const refocusWindowMs = 5000;
const refocusEveryMs = 50;

function tryRefocus(el: HTMLElement) {
  if (Date.now() > refocusMenuUntil || !el.isConnected) return;
  const active = document.activeElement;
  if (active && active !== document.body) return;
  el.focus();
  if (document.activeElement !== el) setTimeout(() => tryRefocus(el), refocusEveryMs);
}

// One stable callback: lit calls it only when the button is created, not on every redraw.
const refocusMenu = ref((el) => {
  if (el instanceof HTMLElement) queueMicrotask(() => tryRefocus(el));
});

async function chooseAlbumAction(value: string, status: Status, people: readonly Person[]) {
  const { id, name, role } = status.folder;
  if (value === "archive") {
    folders.archive(id, name);
    return;
  }
  if (value === "newAlbum") {
    const { blocked } = blocksActor.snapshot().context;
    albumFromAlbum.start({ name, people: peopleToAsk(people, { blocked }) });
    return;
  }
  if (value === "restore") {
    refocusMenuUntil = Date.now() + refocusWindowMs;
    folders.restore(id, name);
    return;
  }
  if (value === "leave" && status.folder.notice?.kind === "removed") {
    const ok = await confirmAction({
      ...removedDeleteSheet(name, adminName(status)),
      tone: "danger",
    });
    if (ok) folders.leave(id, name, true);
    return;
  }
  if (value === "leave" && role === "creator") {
    await handOverAlbum(status, people);
    return;
  }
  if (value === "leave") {
    const g = galleryViewModel(galleryActor.snapshot(), null);
    const mine = g.settled
      ? photosInScope(g.photos, { kind: "album", id }).filter((p) => p.mine)
      : undefined;
    const ok = await confirmAction({
      title: copy("album.leave", { name }),
      detail: leaveDetail({
        role: role === "member" ? "member" : "reader",
        adminName: adminName(status),
        mine,
        people,
      }),
      confirmLabel: copy("album.leave_2"),
      tone: "danger",
    });
    if (ok) folders.leave(id, name);
    return;
  }
  if (value === "delete") {
    const others = people.filter((p) => !p.you);
    const sheet = deleteSheet({ name, photos: status.photos, others });
    const ok = await confirmAction({
      ...sheet,
      confirmLabel: copy("album.delete_album"),
      tone: "danger",
    });
    if (ok) folders.delete(id, name);
  }
}

/** Settled, or reloading a list that is already known: a reload must not swallow a tap on the menu. */
function menuReady(vm: ReturnType<typeof foldersViewModel>) {
  const known = vm.folders.length > 0 || vm.archived.length > 0;
  return vm.settled || (vm.state === "loadingAlbums" && known);
}

interface AlbumMenuOptions {
  people: readonly Person[];
  blocked: Record<string, string>;
  busy: boolean;
  archived: boolean;
}

function albumMenu(status: Status, options: AlbumMenuOptions) {
  const { people, blocked, busy, archived } = options;
  const items = albumMenuItems(
    status.folder.role,
    Boolean(status.folder.pending),
    status.folder.notice?.kind === "removed",
    {
      handing: Boolean(status.folder.handingOver),
      collaborators: handOverChoices(people).length,
    },
    archived,
    status.folder.name,
    peopleToAsk(people, { blocked }).length,
  );
  return html`<wa-dropdown
    placement="bottom-end"
    @wa-select=${(e: CustomEvent<{ item: { value: string } }>) =>
      void chooseAlbumAction(e.detail.item.value, status, people)}
  >
    <button
      slot="trigger"
      class="ui-icon-btn"
      data-album-menu
      aria-label=${copy("album.more_options")}
      ${refocusMenu}
    >
      <svg
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="currentColor"
        aria-hidden="true"
      >
        <circle cx="12" cy="5" r="2" />
        <circle cx="12" cy="12" r="2" />
        <circle cx="12" cy="19" r="2" />
      </svg>
    </button>
    ${items.map(
      (item) =>
        html`<wa-dropdown-item
          value=${item.value}
          variant=${item.danger ? "danger" : "default"}
          ?disabled=${busy}
          >${item.label}${
            item.hint
              ? html`<span class="block max-w-64 text-xs text-muted">${item.hint}</span>`
              : null
          }</wa-dropdown-item
        >`,
    )}
  </wa-dropdown>`;
}

type PeopleVm = ReturnType<typeof peopleViewModel>;
type Status = NonNullable<ReturnType<typeof syncViewModel>["status"]>;

const memberNames = new Map<string, string>();
const removedPeople = new Map<
  string,
  {
    name: string;
    album: string;
    folderId: string;
    code: string;
    /** The row read as connected when the Admin tapped Remove; the toast says so. */
    connected: boolean;
  }
>();

onOutput(peopleActor, (e) => {
  if (e.type !== "viewerLetAddPhotos" && e.type !== "VIEWER_LET_ADD_PHOTOS") return;
  const { name } = e.payload as { name: string };
  toast(copy("album.can_add_photos_now", { name: name || copy("album.they") }));
});

onOutput(peopleActor, (e) => {
  if (e.type !== "memberMadeViewer" && e.type !== "MEMBER_MADE_VIEWER") return;
  const key = (e.payload as { memberKey: string }).memberKey;
  const name = memberNames.get(key);
  toast(name ? copy("album.is_a_viewer_now", { name }) : copy("album.they_re_a_viewer_now"));
  memberNames.delete(key);
});

onOutput(peopleActor, (e) => {
  if (e.type !== "inviteWithdrawn" && e.type !== "INVITE_WITHDRAWN") return;
  const name = (e.payload as { name: string }).name;
  toast(
    name ? copy("invite.took_back_name_s_invite", { name }) : copy("invite.took_back_the_invite"),
  );
});

onOutput(peopleActor, (e) => {
  if (e.type !== "memberRemoved" && e.type !== "MEMBER_REMOVED") return;
  const key = (e.payload as { memberKey: string }).memberKey;
  const removed = removedPeople.get(key);
  removedPeople.delete(key);
  if (!removed) return;
  inviteLink.linkReplaced(removed.folderId, removed.code, removed.name);
  const text = removed.connected
    ? copy("album.no_longer_in_phone_on", { name: removed.name, album: removed.album })
    : copy("album.no_longer_in_phone_off", { name: removed.name, album: removed.album });
  toast(text, {
    action: { label: copy("album.copy_new_link"), run: () => void copyNewLink(removed.folderId) },
  });
});

/** Reads the album at tap time, so the link is made with the refreshed code. */
async function copyNewLink(folderId: string) {
  const status = syncViewModel(syncActor.snapshot()).status;
  if (status?.folder.id !== folderId) {
    toast(copy("invite.couldn_t_copy_the_invite_2"));
    return;
  }
  await copyInviteLink(status.folder, status.name);
}

/** The toast when Decline is tapped: who was declined, with Undo until it closes. */
export function declinedToast(requesterName: string): string {
  return requesterName && requesterName !== copy("requests.they")
    ? copy("album.declined", { requesterName })
    : copy("album.declined_unnamed");
}

/** After Accept the card leaves and the new row can sit below the fold: bring the row to the middle of the screen and focus it. The row can arrive after the answer, so wait for it. */
export function revealMember(key: string, tries = 60): void {
  const row = [...document.querySelectorAll<HTMLElement>("[data-member-key]")].find(
    (el) => el.dataset.memberKey === key,
  );
  if (row) {
    row.scrollIntoView({ block: "center" });
    row.focus({ preventScroll: true });
    return;
  }
  if (tries > 0) setTimeout(() => revealMember(key, tries - 1), 100);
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

onOutput(requestsActor, (e) => {
  if (e.type === acceptedPersonLeft.type) {
    // The card is about to go: a focus on it moves to the link to the same place.
    const card = document.querySelector('[data-motion-key="section:accepted"]');
    if (card?.contains(document.activeElement)) {
      document.querySelector<HTMLElement>("[data-album-photos-link]")?.focus();
    }
    return;
  }
  if (e.type === allAccepted.type && isAcceptedBatch(e.payload)) {
    toast(acceptAllToast(e.payload));
    return;
  }
  if (e.type === declineHeld.type) {
    const { folderId, requesterKey, requesterName } = e.payload as {
      folderId: string;
      requesterKey: string;
      requesterName: string;
    };
    toast(declinedToast(requesterName), {
      action: {
        label: copy("albums.undo"),
        run: () => requests.undoDecline(folderId, requesterKey),
      },
      onClose: () => void requests.sendDecline(folderId, requesterKey),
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
  if (e.type !== answerSent.type) return;
  const a = e.payload as { requesterKey: string; requesterName: string; approve: boolean };
  if (!a.approve) toast(declinedToast(a.requesterName));
});

/** A name from another phone on one line: whitespace collapsed so it cannot add a line to a sheet. */
function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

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
  people: readonly Pick<Person, "key" | "name" | "you" | "connected">[];
}

/** What the Remove sheet says, one line per phone group joined by \n: what the person's phone keeps, whether the photos they added leave this phone, and which other phones drop them now or the next time they connect. */
export function removeDetail(options: RemoveDetailOptions): string {
  const { person, photos, people } = options;
  // A name comes from another phone: collapse whitespace so it cannot add a line.
  const name = oneLine(person.name);
  const own = photos?.filter((p) => p.member?.key === person.key) ?? [];
  const keeps = photos === undefined ? undefined : memberKeeps(photos, person.key);
  const kept = keeps?.kind === "known" ? keeps.yours + keeps.others + own.length : undefined;
  const line1 =
    kept === undefined
      ? copy("album.remove_phone_keeps_unknown", { name })
      : kept === 0
        ? copy("album.remove_phone_keeps_none", { name })
        : copy("album.remove_phone_keeps", { name, count: photoCount(kept) });
  const line2 =
    photos === undefined
      ? copy("album.remove_added_leave_now_unknown", { name })
      : own.length === 0
        ? ""
        : copy("album.remove_added_leave_now", {
            count: photoCount(own.length),
            name,
            a: own.length,
          });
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
  return lines.join("\n");
}

/** The words under an Admin's name: who left and handed the album on when it was handed on, else the plain role. */
export function adminLineText(p: Pick<Person, "handedBy" | "name">, album: string) {
  if (p.handedBy === undefined) return t("member.role_admin");
  return t("member.handed_to", { fromName: p.handedBy, album, name: p.name });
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

function memberLine(p: PeopleVm["people"][number], album: string) {
  switch (p.role) {
    case "admin":
      return html`<p class="text-xs text-muted">${adminLineText(p, album)}</p>`;
    case "collaborator":
      return html`<p class="text-xs text-muted">${t("member.role_collaborator")}</p>`;
    case "viewer":
      return html`<p class="text-xs text-muted">${t("member.role_viewer")}</p>`;
    case "waiting":
      return html`<p class="text-xs text-muted">${t("member.waiting_for_admin")}</p>`;
  }
}

/** Ada's line while Summer is being handed to Ben: it ends when his phone is on, and Stay Admin calls it off until Ben's phone has confirmed. */
export function handingLine(folder: Pick<FolderSummary, "id" | "name" | "handingOver">) {
  const h = folder.handingOver;
  if (!h) return null;
  return html`<div
    class="flex items-center gap-3 rounded-xl bg-subtle px-4 py-2.5 ring-1 ring-trust-amber/40"
  >
    <p class="min-w-0 flex-1 text-sm text-fg" role="status">
      ${copy("album.handing_over", { album: folder.name, name: h.name })}
    </p>
    ${
      h.final
        ? null
        : html`<button
            class="ui-btn-ghost shrink-0"
            @click=${() => {
              folders.stayAdmin(folder.id, folder.name);
              document
                .querySelector<HTMLElement>(`[aria-label="${copy("album.more_options")}"]`)
                ?.focus();
            }}
          >
            ${t("album.hand_over_stay")}
          </button>`
    }
  </div>`;
}

export function roleCaption(folder: Pick<FolderSummary, "role" | "pending" | "notice">) {
  if (folder.pending || folder.notice?.kind === "removed") return null;
  switch (folder.role) {
    case "creator":
      return html`<p class="text-sm text-muted">${t("album.you_re_the_admin_you_add")}</p>`;
    case "member":
      return html`<p class="text-sm text-muted">${t("album.you_can_add_photos")}</p>`;
    case "reader":
      return html`<p class="text-sm text-muted">${t("album.you_can_see_every_photo")}</p>`;
  }
}

function memberRow(
  vm: PeopleVm,
  p: PeopleVm["people"][number],
  holding: MemberHolding | undefined,
) {
  const photosLine = memberPhotosLine(holding);
  const identity = p.identity;
  const dot = presenceDot({
    tone: p.connected ? "success" : "neutral",
    label: p.presence,
    size: "md",
    class: "shrink-0",
  });
  const tappable = p.tappable && !p.you && identity !== undefined;
  const body = html`${memberBadge(p.name, p.color)}
    <div class="min-w-0 flex-1">
      <p class="flex min-w-0 items-center gap-1.5 text-sm font-medium text-fg">
        <span class="truncate">${p.name}${p.you ? copy("album.you") : ""}</span>
        ${p.you ? null : p.showPresence ? html`<span aria-hidden="true">${dot}</span>` : dot}
        ${p.friend ? html`<span class="shrink-0 text-xs font-normal text-muted">${t("album.friend")}</span>` : null}
      </p>
      ${memberLine(p, vm.folder?.name ?? "")}${askLine(p)}${photosLine === "" ? null : html`<p class="text-xs text-muted" data-member-photos>${photosLine}</p>`}${p.showPresence ? html`<p class="text-xs text-muted" data-member-presence>${p.presence}</p>` : null}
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
      ${
        tappable && !p.friend
          ? html`<p class="truncate text-xs font-medium text-accent">
              ${t("friend_sheet.add_to_friends")} ›
            </p>`
          : null
      }
    </div>`;
  const handingKey = vm.folder?.handingOver?.key.toLowerCase();
  const controls = vm.isAdmin && !p.you && !p.admin && p.key.toLowerCase() !== handingKey;
  const roleButtonClass =
    "ui-btn-ghost min-w-0 flex-1 basis-40 justify-start text-left [overflow-wrap:anywhere]";
  const waitingAskedAt = p.ask === "asking" ? p.askedAt : undefined;
  const notNow =
    waitingAskedAt === undefined
      ? nothing
      : html`<button
          class=${roleButtonClass}
          data-row-not-now=${p.key}
          ?disabled=${vm.busy}
          @click=${() => {
            if (!vm.folder) return;
            people.putAskAway(vm.folder.id, {
              memberKey: p.key,
              askedAt: waitingAskedAt,
              name: p.name,
            });
          }}
        >
          ${t("gallery.ask_not_now")}
        </button>`;
  return html`<li
    class="py-2 outline-none"
    data-motion-key=${p.key}
    data-member-key=${p.key}
    tabindex="-1"
  >
    ${
      tappable
        ? html`<button
            class="flex w-full min-w-0 items-center gap-3 text-left"
            @click=${(e: Event) => {
              rememberFocus(e.currentTarget as HTMLElement);
              friends.open({ identity, ownName: p.ownName });
            }}
          >
            ${body}
          </button>`
        : html`<div class="flex min-w-0 items-center gap-3">${body}</div>`
    }
    ${
      controls
        ? html`<div class="mt-2 flex flex-wrap gap-2 pl-12">
            ${
              p.viewer
                ? html`<button
                    class=${roleButtonClass}
                    ?disabled=${vm.busy}
                    @click=${() => {
                      if (!vm.folder) return;
                      people.letViewerAddPhotos(vm.folder.id, p.key, p.name);
                    }}
                  >
                    ${t("album.let_add_photos", { name: p.name })}
                  </button>`
                : html`<button
                    class=${roleButtonClass}
                    ?disabled=${vm.busy}
                    @click=${async () => {
                      const ok = await confirmAction({
                        title: copy("album.make_a_viewer_2", { name: p.name }),
                        detail: copy("album.keeps_seeing_every_photo_but", { name: p.name }),
                        confirmLabel: copy("album.make_viewer"),
                        cancelLabel: copy("album.keep_as_collaborator"),
                      });
                      if (ok && vm.folder) {
                        memberNames.set(p.key, p.name);
                        people.makeViewer(vm.folder.id, p.key);
                      }
                    }}
                  >
                    ${t("album.make_a_viewer", { name: p.name })}
                  </button>`
            }
            ${notNow}
            ${
              vm.folder && !vm.folder.handingOver
                ? html`<button
                    class=${roleButtonClass}
                    ?disabled=${vm.busy}
                    @click=${() => {
                      if (vm.folder) void confirmHandOver(vm.folder, p);
                    }}
                  >
                    ${t("album.hand_over_to", { album: vm.folder.name, name: p.name })}
                  </button>`
                : null
            }
            <button
              class="${roleButtonClass} text-danger-fg"
              ?disabled=${vm.busy}
              @click=${async () => {
                const g = galleryViewModel(galleryActor.snapshot(), null);
                const photos =
                  g.settled && vm.folder
                    ? photosInScope(g.photos, { kind: "album", id: vm.folder.id })
                    : undefined;
                const ok = await confirmAction({
                  title: copy("album.remove", { name: p.name }),
                  detail: removeDetail({ person: p, photos, people: vm.people }),
                  confirmLabel: copy("album.remove_2"),
                  tone: "danger",
                });
                if (!ok || !vm.folder) return;
                removedPeople.set(p.key, {
                  name: p.name,
                  album: vm.folder.name,
                  folderId: vm.folder.id,
                  code: vm.folder.invite?.code ?? "",
                  connected: p.connected,
                });
                people.remove(vm.folder.id, p.key);
              }}
            >
              ${t("album.remove_name", { name: p.name })}
            </button>
          </div>`
        : null
    }
  </li>`;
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
  meaning: string;
  onClick: () => void;
  buttonClass: string;
}

function inviteAccept(request: InviteRequest, options: InviteAcceptOptions) {
  const descriptionId = `${requestKey(request)}:${options.label}`;
  return html`<button
    class=${options.buttonClass}
    aria-describedby=${descriptionId}
    ?disabled=${options.busy}
    @click=${options.onClick}
  >
    <span class="flex w-full flex-col items-start text-left">
      <span>${options.label}</span>
      <span id=${descriptionId} class="text-xs font-normal" aria-hidden="true">${options.meaning}</span>
    </span>
  </button>`;
}

/** "Asked 5 min ago", with which of the album's links it came through and when it was made, when the phone could tell. */
function askedLine(r: PeopleVm["requests"][number]): TemplateResult {
  const when = formatRelative(r.requestedAt);
  if (!r.link || !linkKindOf(r.link)) return t("album.asked", { when });
  return t("album.asked_with_link", { when, link: linkName(r.link) });
}

/** "You removed Bo this morning", or "Ada removed Bo on 12 Nov" when an earlier Admin did it. */
function removedLine(removed: { name: string; at: number; by?: string }): TemplateResult {
  const when = linkMadeText(removed.at);
  return removed.by === undefined
    ? t("album.removed_by_you", { name: removed.name, when })
    : t("album.removed_by", { by: removed.by, name: removed.name, when });
}

/** Who is asking: name, Friend tag, removed earlier, warning, real name, when, three words and declined earlier. The card and the sheet share it. */
export function requestIdentity(r: PeopleVm["requests"][number], joining: TemplateResult | null) {
  return html` <p class="text-sm text-fg">
      <span class="font-semibold">${r.name}</span>
      ${joining}${
        r.friend ? html`<span class="ml-1 text-xs text-muted">${t("album.friend")}</span>` : null
      }
    </p>
    ${r.removedEarlier ? html`<p class="text-xs font-semibold text-warn-fg">${removedLine(r.removedEarlier)}</p>` : null}
    ${r.sameNameIn ? html`<p class="text-xs font-semibold text-warn-fg">${t("album.same_name_in", { name: r.name, folderName: r.folderName, presence: r.sameNameIn })}</p>` : null}
    ${r.clash ? html`<p class="text-xs font-semibold text-warn-fg">${t("album.not_your_friend", { clash: r.clash })}</p>` : null}
    ${
      r.friend && r.requesterName !== r.name
        ? html`<p class="text-xs text-muted">${r.requesterName}</p>`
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
 * Under the three words: what to check, or for a name clash, why to be careful.
 * Without a clash it also says to ask for the words if the requester is not in the room.
 * Nothing without words.
 */
function checkSentence(r: PeopleVm["requests"][number]) {
  if (!r.checkCode) return null;
  const sentence = r.clash
    ? t("people.someone_not_in_your_friends")
    : html`${t("album.same_words_on_phone", { name: r.name })} ${t("album.ask_for_the_words", { name: r.name })}`;
  return html`<p class="mt-1 text-xs text-muted">${sentence}</p>`;
}

function requestRow(r: PeopleVm["requests"][number], busy = false, failure: string | null = null) {
  const accept = (role: "reader" | "member") => () =>
    requests.respond(r.folderId, r.requesterKey, true, role);
  return html`<li class="ui-request-card" data-motion-key=${requestKey(r)}>
    ${requestIdentity(r, t("album.wants_to_join", { folderName: r.folderName }))}
    ${checkSentence(r)}
    ${
      r.viaInvite
        ? html`<div class="mt-2 flex flex-col gap-2">
            ${inviteAccept(r, {
              busy,
              label: copy("album.accept_as_viewer"),
              meaning: copy("album.sees_every_photo_can_t"),
              onClick: accept("reader"),
              buttonClass: "ui-btn-primary w-full",
            })}
            ${inviteAccept(r, {
              busy,
              label: copy("album.accept_as_collaborator"),
              meaning: copy("album.sees_every_photo_and_can"),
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
            <button class="ui-btn-primary flex-1" ?disabled=${busy} @click=${accept("member")}>
              ${t("album.accept")}
            </button>
          </div>`
    }
    ${failure ? html`<div class="mt-2">${errorBanner(failure, () => requests.retry())}</div>` : null}
  </li>`;
}

interface AcceptAllButtons {
  folderId: string;
  requesterKeys: string[];
  /** An answer or a reload is under way, so a tap now would be dropped. */
  busy: boolean;
}

/** Accept all as Viewers and as Collaborators: each opens the sheet that names everyone first. */
function acceptAllButtons(options: AcceptAllButtons): TemplateResult {
  const { folderId, requesterKeys, busy } = options;
  const count = requesterKeys.length;
  function acceptAllAsViewers() {
    requests.acceptAll({ folderId, requesterKeys, role: "reader" });
  }
  function acceptAllAsCollaborators() {
    requests.acceptAll({ folderId, requesterKeys, role: "member" });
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
          busy: reqVm.responding || reqVm.loading,
        })
      : nothing;
  return html`<section
    class="ui-card-warning p-5"
    data-motion-key="section:requests"
  >
    <h2 class="ui-label mb-3">${t("album.asking_to_join")}</h2>
    ${hint !== "" ? html`<p class="mb-3 text-xs text-muted">${hint}</p>` : null}
    <ul class="space-y-2" ${gridMotion({ keys: vm.requests.map(requestKey), settle: id })}>
      ${repeat(vm.requests, requestKey, (r) =>
        requestRow(
          r,
          reqVm.responding || reqVm.loading,
          reqVm.failedAnswer?.folderId === r.folderId &&
            reqVm.failedAnswer.requesterKey === r.requesterKey
            ? reqVm.error
            : null,
        ),
      )}
    </ul>
    ${acceptAllRow}
  </section>`;
}

/** Accept removes the focused button: put focus on the card's link. */
function focusOnce(el: Element | undefined) {
  if (!(el instanceof HTMLElement)) return;
  queueMicrotask(() => el.focus({ preventScroll: true }));
}

/** After Accept: who is in, and a button to the photos. Primary only while no other request waits, so the page has one primary action. */
function acceptedCard(
  id: string,
  vm: PeopleVm,
  reqVm: ReturnType<typeof requestsViewModel>,
  friends: Record<string, string>,
) {
  const accepted = reqVm.accepted;
  if (accepted === null || accepted.folderId !== id) return null;
  const name = requestRowOf(accepted, friends).name;
  return keyed(
    accepted.requesterKey,
    html`<section class="ui-card p-5" data-motion-key="section:accepted">
      <p class="text-sm text-fg">${t("album.name_is_in", { name })}</p>
      <a
        ${ref(focusOnce)}
        class="${vm.requests.length > 0 ? "ui-btn-ghost" : "ui-btn-primary"} mt-3 inline-flex items-center"
        href="/albums/${encodeURIComponent(id)}"
        >${t("album.see_photos")}</a
      >
    </section>`,
  );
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

function membersSection(vm: PeopleVm, id: string, holdings: Map<string, MemberHolding>) {
  const anyPreviews = vm.people.some((p) => (holdings.get(p.key)?.previews ?? 0) > 0);
  const previewMeans = anyPreviews
    ? html`<p class="mt-2 text-xs text-muted">${t("members.preview_means")}</p>`
    : nothing;
  return html`<section class="ui-card p-5" data-motion-key="section:members">
    <h2 class="ui-label">${t("album.members")}</h2>
    <p class="mb-2 mt-1 text-xs text-muted">${t("album.everyone_in_the_album_sees")}</p>
    ${vm.error ? html`<p class="mb-2 text-xs text-danger-fg" role="alert">${friendlyError(vm.error)}</p>` : null}
    <ul
      class="divide-y divide-line"
      ${gridMotion({ keys: vm.people.map((p) => p.key), settle: id })}
    >
      ${repeat(
        vm.people,
        (p) => p.key,
        (p) => memberRow(vm, p, holdings.get(p.key)),
      )}
    </ul>
    ${previewMeans}
    <p class="mt-2 text-xs text-muted">${t("album.connected_means_they_have_justus")}</p>
  </section>`;
}

/** Enrolling by raw drive key: a troubleshooting path, so it lives under
 * Advanced; everyday approval goes through the requests above. */
function enrollSection(status: Status, settled: boolean, busy: boolean) {
  if (status.folder.role !== "creator") return null;
  return html`
    <section class="mt-5">
      <h3 class="text-sm font-semibold text-fg">${t("album.add_a_member_by_drive")}</h3>
      <p class="mb-3 mt-1 text-sm">${t("album.paste_a_device_s_drive")}</p>
      <form
        class="flex flex-col gap-2 sm:flex-row"
        @submit=${(e: SubmitEvent) => {
          e.preventDefault();
          const form = e.target as HTMLFormElement;
          const key = (form.querySelector("[data-k]") as HTMLInputElement | null)?.value.trim();
          const name = (form.querySelector("[data-n]") as HTMLInputElement | null)?.value.trim();
          if (key && name) sync.enroll(key, name);
        }}
      >
        <input
          class="ui-input flex-1"
          placeholder=${copy("album.device_drive_key_hex")}
          aria-label=${copy("album.device_drive_key")}
          data-k
          spellcheck="false"
          autocapitalize="none"
          autocomplete="off"
          autocorrect="off"
        />
        <input
          class="ui-input w-full sm:w-40"
          placeholder=${copy("album.device_name")}
          aria-label=${copy("album.device_name_2")}
          data-n
        />
        <button class="ui-btn-ghost" type="submit" ?disabled=${busy || !settled}>
          ${t("album.enroll")}
        </button>
      </form>
    </section>
  `;
}

// A hypercore key is a read capability: whoever holds it can download and
// read that drive. The discovery key is a hash of it, only good for finding
// peers on the network.
function keyRow(name: string, value: string, about: string, secret = false) {
  return html`<div class="space-y-1">
    <dt class="text-sm text-fg">${name}</dt>
    <dd class="text-sm">${about}</dd>
    ${
      secret && value
        ? secretValue(name, value)
        : html`<dd class="break-all font-mono">${value || "—"}</dd>`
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
  return html`<dd class="group flex items-start gap-2">
    <span class="min-w-0 flex-1 font-mono group-has-[:checked]:hidden">••••••••••••••••</span>
    <span class="hidden min-w-0 flex-1 break-all font-mono group-has-[:checked]:block"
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
  </dd>`;
}

function advancedSection(status: Status, settled: boolean, busy: boolean) {
  const driveKey = status.folder.driveKey || status.driveKey;
  return html`<details class="text-xs text-muted" data-motion-key="section:advanced">
    <summary class="ui-label cursor-pointer select-none">${t("album.advanced")}</summary>
    <dl class="mt-3 grid grid-cols-2 gap-y-2 text-sm">
      <dt class="text-muted">${t("album.peers_reachable")}</dt>
      <dd>${status.peers}</dd>
      <dt class="text-muted">${t("album.photos_2")}</dt>
      <dd>${status.photos}</dd>
      <dt class="text-muted">${t("album.members")}</dt>
      <dd>${status.members.length}</dd>
    </dl>
    <p class="mt-4 text-sm text-fg">${t("album.technical_keys_for_troubleshooting_do")}</p>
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
      ${keyRow(
        copy("album.your_drive_key"),
        driveKey,
        copy("album.where_this_device_keeps_the"),
        true,
      )}
    </dl>
    ${enrollSection(status, settled, busy)}
  </details>`;
}

function albumBody(
  id: string,
  vm: PeopleVm,
  syncVm: ReturnType<typeof syncViewModel>,
  friends: Record<string, string>,
  reqVm: ReturnType<typeof requestsViewModel>,
) {
  const { status, state, busy, settled, error, fatal } = syncVm;
  const showingThisAlbum = status?.folder.id === id;
  const needsReports = vm.isAdmin && showingThisAlbum && reportsLoadedFor !== id;
  if (needsReports) {
    reportsLoadedFor = id;
    flags.load(id);
  }
  const back = html`<a class="text-sm text-muted hover:text-fg" href="/sharing"
    >${t("album.sharing")}</a
  >`;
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
  const removed = status.folder.notice?.kind === "removed";
  const inviteLinks = status.folder.invite?.links ?? [];
  return html`<div
    class="contents"
    ${gridMotion({ keys: vm.requests.map(requestKey), settle: id })}
    ${arrivalFocusWithin(id)}
  >
    ${renderAlbumFull({
      back: copy("album.sharing"),
      name: status.folder.name,
      role: removed ? undefined : roleLabel(status.folder.role, status.folder.pending),
      menu: html`${watch(foldersActor, (fs) =>
        watch(blocksActor, (bs) =>
          albumMenu(status, {
            people: vm.people,
            blocked: bs.context.blocked,
            busy: !menuReady(foldersViewModel(fs)),
            archived: foldersViewModel(fs).archived.some((f) => f.id === id),
          }),
        ),
      )}`,
      about: html`${roleCaption(status.folder)}
      ${albumNotice(status.folder.notice, status.folder.name)} ${handingLine(status.folder)}`,
      actions: html`${watch(foldersActor, (fs) =>
        foldersViewModel(fs).archived.some((f) => f.id === id)
          ? null
          : html`<div class="flex flex-wrap items-center gap-2">
              ${
                !removed && planAdd(id, [status.folder], status).kind === "direct"
                  ? addPhotosButton(id)
                  : null
              }
              <a
                class="ui-btn-ghost inline-flex items-center"
                href="/albums/${id}"
                data-album-photos-link
                >${t("album.see_photos_in_this_album")}</a
              >
            </div>`,
      )}`,
      problem: html`${errorBanner(
        error,
        state === "couldNotCheckAlbum" && !fatal ? () => sync.retry() : undefined,
        fatal ? () => window.location.reload() : undefined,
      )}`,
      requests: html`${requestsSection(vm, id, reqVm)}${acceptedCard(id, vm, reqVm, friends)}${declinedLines({ id, reqVm, links: inviteLinks })}${reportsRow(vm)}`,
      invite: html`<div data-motion-key="section:invite">
        ${invitePanel(
          status.folder,
          status.name,
          adminName(status),
          vm.qrShown,
          () => people.showQr(),
          status.members.flatMap((m) => (m.identity ? [m.identity] : [])),
          friends,
          vm.busy,
          vm.takeBackError,
        )}
      </div>`,
      members: html`${removed ? null : watch(galleryActor, (g) => membersSection(vm, id, memberHoldings(photosInScope(galleryViewModel(g, null).photos, { kind: "album", id }), vm.people)))}`,
      advanced: html`${advancedSection(status, settled, busy)}`,
      sheets: html`${friendSheetView()} ${addFriendSheetView()} ${albumFromAlbumSheetView()}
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

/** Add photos: pick for this album, then open it to watch them arrive. Disabled while the
 * gallery can't take a pick, as on the photos page. */
function addPhotosButton(id: string) {
  const after = () => open(`/albums/${id}`);
  return html`${pickerInput(id, after)}${watch(galleryActor, (g) => {
    const vm = galleryViewModel(g, null);
    return html`<button
      class="ui-btn-action"
      ?disabled=${!vm.settled}
      @click=${() => void startAdd(id, "library", after)}
    >
      ${t("album.add_photos")}
    </button>`;
  })}${addVideosButton({
    press: () => void addVideos(id).then((isAdding) => isAdding && after()),
  })}${videoReadingLine(id)}`;
}

/** Leaving the page with the Accept all sheet open closes it, so no other album is left with disabled buttons. */
onPageChange(() => {
  reportsLoadedFor = undefined;
  requests.forgetAccepted();
  if (requests.state() === "confirmingAcceptAll") requests.cancelAcceptAll();
});

export function albumView(id: string) {
  return watch(peopleActor, (ps) =>
    watch(syncActor, (ss) =>
      watch(requestsActor, (rs) =>
        watch(friendsActor, (fs) =>
          watch(presenceClockActor, (pc) => {
            const syncVm = syncViewModel(ss);
            const vm = peopleViewModel(ps, {
              status: syncVm.status,
              requests: rs.context.requests,
              friends: fs.context.friends,
              presence: pc.context,
            });
            return albumBody(id, vm, syncVm, fs.context.friends, requestsViewModel(rs));
          }),
        ),
      ),
    ),
  );
}

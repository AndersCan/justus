import { toggleCalendar } from "../photo-calendar/calendar-toggle";
import {
  type FolderSummary,
  type KeepAll,
  type KeepAllChange,
  type KeepAllSetting,
  type LastCopiesShown,
  type Photo,
} from "@justus/core";
import { html, nothing } from "lit-html";
import { live } from "lit-html/directives/live.js";
import { watch } from "@mantaq/lit";
import { copy, t } from "../copy/copy";
import { isStoreApp } from "../utils/is-store-app";
import { blocksActor } from "../machines/blocks-machine";
import {
  canSaveOut,
  canShareOut,
  albumOptionsOf,
  sharePhotos,
} from "../machines/share-photos/share-photos";
import { copyPhotos } from "../machines/copy-photos/copy-photos";
import type { PhotosToCopy } from "../machines/copy-photos/copy-photos-machine";
import { folders, foldersActor, foldersViewModel } from "../machines/folders-machine";
import { friendsActor } from "../machines/friends-machine";
import { galleryActor, galleryViewModel } from "../machines/gallery-machine";
import { prefs } from "../machines/prefs-machine";
import { presenceClockActor } from "../machines/presence-clock-machine";
import { albumFromAlbum } from "../machines/sharing/album-from-album";
import type { syncViewModel } from "../machines/sync-machine";
import { countToShow } from "../utils/arrival-line";
import { leaverHolders, onNoOtherPhone } from "../utils/holders";
import { type ItemCount, countItems, itemsText } from "../utils/items-text";
import { buildPeople, nameList, type Person } from "../utils/people";
import { photosInScope, type PhotoSort } from "../utils/photo-scope";
import { lackingPhotos } from "../utils/lacking-photos";
import { isHeldHere } from "../utils/video-words";
import { peopleToAsk } from "./album-from-album-sheet";
import { confirmAction } from "./confirm";
import { toast } from "./toast";
import { ownPhotosToCopy } from "./copy-photos-sheet";
import { adminName } from "./invite";
import { inNativeShell } from "./photo-picker";
import { steadyEntries } from "./steady-menu";
import { isOnlyLookedAt } from "../utils/only-looked-at";
import { leaveHeld } from "../utils/leave-held";

type Status = NonNullable<ReturnType<typeof syncViewModel>["status"]>;

function lastCopiesText(options: LeaveDetailOptions): string {
  const { shown = {}, ledByLostPhone, onlyYours } = options;
  const { lastCopies = 0, isUnchecked } = shown;
  const isYours = ledByLostPhone === "yours";
  if (isUnchecked) {
    return isYours ? copy("album.leave_unchecked_lost_phone") : copy("originals.leave_unchecked");
  }
  const lost = isYours && onlyYours ? onlyYours : { photos: lastCopies, videos: 0 };
  if (lost.photos + lost.videos === 0) return "";
  const count = itemsText(lost);
  return isYours
    ? copy("album.leave_last_copies_lost_phone", { count })
    : copy("originals.leave_last_copies", { count });
}

/** As the phone counts them when somebody leaves: also those of which the other phones were not seen for 30 days. */
function isLastCopyOfOthers(photo: Photo): boolean {
  const { mark, mine } = photo;
  return !mine && (mark === "onlyHere" || mark === "notSeenLately");
}

interface LeaveDetailOptions {
  role: "member" | "reader";
  adminName: string;
  /** This phone's own photos in the album; undefined while the photo list is not loaded. */
  mine: readonly Photo[] | undefined;
  people: readonly Pick<Person, "key" | "name" | "you" | "admin" | "connected">[];
  /** Set when no Admin is left to send an invite link. */
  ledByLostPhone?: FolderSummary["ledByLostPhone"];
  /** How many originals others added may be on no other phone any more, or that this could not be checked. */
  shown?: LastCopiesShown;
  /** On a new phone, in an album led on the lost one: how many no other person's phone may have, the person's own from the lost phone too. */
  onlyYours?: ItemCount;
}

/** What the Leave sheet says. Photos from others that are lost come first, on a line of their own. */
export function leaveDetail(options: LeaveDetailOptions): string {
  const own = leaveOwnDetail(options);
  const lost = lastCopiesText(options).trim();
  return lost === "" ? own : `${lost}\n${own}`;
}

/** For a Collaborator, how many photos they added, who loses them now or when their phone connects, and which no other phone has. */
function leaveOwnDetail(options: LeaveDetailOptions): string {
  const { role, adminName, mine, people, ledByLostPhone } = options;
  if (ledByLostPhone === "yours") return copy("album.leave_led_by_lost_phone");
  const comeBack = ledByLostPhone
    ? copy("album.leave_no_way_back")
    : copy("album.leave_come_back", { adminName });
  if (role === "reader") return copy("album.leave_no_photos_added") + comeBack;
  if (mine === undefined) return copy("album.it_disappears_from_this_phone") + comeBack;
  if (mine.length === 0) return copy("album.leave_no_photos_added") + comeBack;
  const k = mine.length;
  const count = itemsText(countItems(mine));
  const base =
    copy("album.leave_takes_your_photos", { count }) +
    copy("album.leave_photos_removed_everywhere", { count });
  const holders = leaverHolders(mine);
  if (holders.kind === "unknown") return base + comeBack;
  const named = people.filter((p) => !p.you && holders.keys.has(p.key));
  // The phone that is connected can be the Admin's old one, which gets nothing any more.
  const loseNow = named.filter((p) => p.admin && p.connected && !ledByLostPhone);
  const now = loseNow.map((p) => p.name);
  const later = named.filter((p) => !loseNow.includes(p)).map((p) => p.name);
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
    holders.sole.length === 0
      ? ""
      : copy("album.leave_only_on_your_phone", {
          count: itemsText(countItems(holders.sole)),
          n: holders.sole.length,
        });
  return base + nowSays + laterSays + only + comeBack;
}

/** The delete sheet: with others it names who loses the album now and who when their phone connects; alone it is just this phone. "Now" only for an open connection, so a phone closed seconds ago is never "now". */
interface DeleteSheetOptions {
  name: string;
  /** Undefined while this phone does not know how many are photos and how many are videos. */
  items: ItemCount | undefined;
  others: readonly Pick<Person, "name" | "connectionOpen">[];
}

export function deleteSheet(options: DeleteSheetOptions) {
  const { name, items, others } = options;
  const count = items === undefined ? copy("count.uncounted") : itemsText(items);
  if (others.length === 0) {
    return {
      title: copy("lightbox.delete", { name }),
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

/** What deleting an album from an old version takes with it. */
function oldDeleteSheet(name: string) {
  return {
    title: copy("album.delete_from_this_phone_title", { name }),
    detail: copy("album.old_version_delete"),
    confirmLabel: copy("album.delete_2"),
  };
}

interface MenuItem {
  value: string;
  label: string;
  hint?: string;
  /** What a screen reader says, where the label needs the heading above it. */
  spoken?: string;
  danger: boolean;
  /** Set on a choice that stays: whether it is the one in use. */
  isChosen?: boolean;
  /** Words over the first of a group. */
  heading?: string;
  /** The first after a group, below a line. */
  isApart?: boolean;
  /** Grey: a tap only says why it cannot be done yet. */
  isHeld?: boolean;
}

interface MenuEntryOptions {
  busy: boolean;
}

/** One line of the album menu. Leaving or deleting stands apart, below a line, and so does what follows the sort. */
function menuEntry(item: MenuItem, options: MenuEntryOptions) {
  const variant = item.danger ? "danger" : "default";
  const type = item.isChosen === undefined ? "normal" : "checkbox";
  // A tap on the one in use would take its tick away.
  const isTicked = live(item.isChosen === true);
  return html`${lineAbove(item)}${headingAbove(item)}<wa-dropdown-item
    aria-label=${item.spoken ?? nothing}
    type=${type}
    value=${item.value}
    variant=${variant}
    ?disabled=${options.busy}
    .checked=${isTicked}
    >${labelOf(item)}${hintBelow(item)}</wa-dropdown-item
  >`;
}

function labelOf(item: MenuItem) {
  return item.isHeld ? html`<span class="text-muted">${item.label}</span>` : item.label;
}

function lineAbove(item: MenuItem) {
  if (!item.danger && item.isApart !== true) return nothing;
  return html`<div class="mt-2 border-t border-line" role="separator"></div>`;
}

function headingAbove(item: MenuItem) {
  if (item.heading === undefined) return nothing;
  return html`<div class="px-3 pb-1 pt-2 text-xs text-muted" aria-hidden="true">${item.heading}</div>`;
}

function hintBelow(item: MenuItem) {
  if (item.hint === undefined) return nothing;
  return html`<span class="block max-w-64 text-xs text-muted">${item.hint}</span>`;
}

/** The ••• menu entries by role: everyone archives; the Admin deletes, others leave. */
export function albumMenuItems(
  role: "creator" | "member" | "reader",
  pending: boolean,
  removed = false,
  name = "",
  others = 0,
): {
  value: "archive" | "leave" | "delete" | "newAlbum";
  label: string;
  hint?: string;
  danger: boolean;
}[] {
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
  const starts = others > 0 ? [archive, newAlbum] : [archive];
  if (role === "creator") {
    return [...starts, { value: "delete", label: copy("album.delete_album"), danger: true }];
  }
  if (removed)
    return [
      ...starts,
      { value: "leave", label: copy("album.delete_from_this_phone"), danger: true },
    ];
  return [...starts, { value: "leave", label: copy("album.leave_album"), danger: true }];
}

function ownPhotosIn(folderId: string): PhotosToCopy {
  const { photos } = galleryViewModel(galleryActor.snapshot(), null);
  return ownPhotosToCopy(photos, { folderId });
}

const SORT_ADDED = "sortAdded";
const SORT_TAKEN = "sortTaken";

function sortItems(sort: PhotoSort): MenuItem[] {
  const heading = copy("gallery.sort_by");
  const added = copy("gallery.date_added");
  const taken = copy("gallery.date_taken");
  return [
    {
      value: SORT_ADDED,
      label: added,
      spoken: `${heading} ${added}`,
      danger: false,
      isChosen: sort === "added",
      heading,
    },
    {
      value: SORT_TAKEN,
      label: taken,
      spoken: `${heading} ${taken}`,
      danger: false,
      isChosen: sort === "taken",
    },
  ];
}

const CALENDAR = "calendar";

/** Shows the photos as months of days; ticked while it does. */
function calendarItem(isCalendar: boolean): MenuItem {
  return {
    value: CALENDAR,
    label: copy("calendar.show"),
    danger: false,
    isChosen: isCalendar,
    isApart: !isCalendar,
  };
}

const KEEP_ALL = "keepAll";
const KEEP_MOBILE_DATA = "keepMobileData";
const KEEP_VIDEOS_FIRST = "keepVideosFirst";

interface SavedCount {
  here: number;
  total: number;
}

type CountedPhoto = Pick<Photo, "mine" | "holders"> &
  Partial<Pick<Photo, "video" | "size" | "original" | "originalState">>;

/** How many of the album's photos and videos this phone has in full; big videos it leaves out, and what was cleared here, are not counted. */
export function countSaved(photos: readonly CountedPhoto[], keepAll?: KeepAll): SavedCount {
  const here = photos.filter(isHeldHere).length;
  return { here, total: here + lackingPhotos(photos, keepAll).length };
}

/** What the line under "Download all" says while it is on. */
export function savedText(keepAll: KeepAll, saved: SavedCount): string | undefined {
  const { here, total } = saved;
  if (!countToShow(saved)) return undefined;
  // Why it waits stands on the page behind the menu.
  const isWaiting = here === total || keepAll.paused !== undefined;
  if (isWaiting) return copy("gallery.saved_count", { here, total });
  return copy("keep_all.saved", { here, total });
}

interface KeepItemsOptions {
  /** Unset while the list of photos is not loaded. */
  saved: SavedCount | undefined;
  /** Only a phone has mobile data. */
  isPhone: boolean;
}

/** Whether this phone fetches everything in the album by itself, and whether mobile data may be used for it. */
export function keepItems(folder: FolderSummary, options: KeepItemsOptions): MenuItem[] {
  const { keepAll } = folder;
  const { saved, isPhone } = options;
  const everything: MenuItem = {
    value: KEEP_ALL,
    label: copy("keep_all.title"),
    hint: !keepAll ? copy("keep_all.off") : saved ? savedText(keepAll, saved) : undefined,
    danger: false,
    isChosen: keepAll !== undefined,
    isApart: true,
  };
  if (!keepAll) return [everything];
  const videosFirst: MenuItem = {
    value: KEEP_VIDEOS_FIRST,
    label: copy("keep_all.videos_first"),
    danger: false,
    isChosen: keepAll.videosFirst === true,
  };
  const mobileData: MenuItem = {
    value: KEEP_MOBILE_DATA,
    label: copy("keep_all.mobile_data"),
    danger: false,
    isChosen: keepAll.mobileData,
  };
  return isPhone ? [everything, videosFirst, mobileData] : [everything, videosFirst];
}

/** Download all as it is now, with one setting changed: the others stay as they are. */
function keepAllChange(folder: FolderSummary, change: Partial<KeepAllSetting>): KeepAllChange {
  const { keepAll } = folder;
  return {
    folderId: folder.id,
    isOn: true,
    mobileData: keepAll?.mobileData === true,
    skipsBigVideos: keepAll?.skipsBigVideos,
    videosFirst: keepAll?.videosFirst,
    ...change,
  };
}

/** Whether every photo is known. A reload keeps the list already shown, so its count stays. */
function isListShown(gallery: ReturnType<typeof galleryViewModel>): boolean {
  return gallery.settled || (gallery.state === "loadingPhotos" && gallery.photos.length > 0);
}

interface LossesOptions {
  albumId: string;
  /** What the phone answered when the person tapped Leave. */
  found: LastCopiesShown;
}

/**
 * What goes for good with an album led on a lost phone. The phone counts only the originals it has that others added.
 * Of the person's own from the lost phone, and of what was never opened here, only the list of photos tells.
 */
function lossesWithLostPhone(options: LossesOptions): { shown: LastCopiesShown; yours: ItemCount } {
  const { albumId, found } = options;
  const gallery = galleryViewModel(galleryActor.snapshot(), null);
  const inAlbum = photosInScope(gallery.photos, { kind: "album", id: albumId });
  // Without any photos the album can still be on its way to this phone.
  const isHere = isListShown(gallery) && inAlbum.length > 0;
  const isListChecked = isHere && inAlbum.every(({ holders }) => holders !== undefined);
  const listed = inAlbum.filter(isLastCopyOfOthers).length;
  const lastCopies = Math.max(listed, found.lastCopies ?? 0);
  const { photos, videos } = countItems(onNoOtherPhone(inAlbum, { now: Date.now() }));
  return {
    shown: { lastCopies, isUnchecked: found.isUnchecked || !isListChecked },
    // Those another phone cleared a moment ago are not in the list yet.
    yours: { photos: photos + lastCopies - listed, videos },
  };
}

interface LeaveLedOptions {
  people: readonly Person[];
}

/** Asks until the person keeps the album or it is left: what the phone found meanwhile is told first. */
async function leaveLedByLostPhone(status: Status, options: LeaveLedOptions): Promise<void> {
  const { id, name } = status.folder;
  let found: LastCopiesShown | undefined = {};
  while (found !== undefined) {
    const { shown, yours } = lossesWithLostPhone({ albumId: id, found });
    const ok = await confirmAction({
      title: copy("album.leave", { name }),
      detail: leaveDetail({
        role: "reader",
        adminName: adminName(status),
        mine: undefined,
        people: options.people,
        shown,
        onlyYours: yours,
        ledByLostPhone: "yours",
      }),
      confirmLabel: copy("album.leave_2"),
      tone: "danger",
    });
    if (!ok) return;
    found = await folders.leave({ folderId: id, name, ...shown });
  }
}

async function chooseAlbumAction(value: string, status: Status, people: readonly Person[]) {
  const { id, name, role } = status.folder;
  if (value === SORT_ADDED || value === SORT_TAKEN) {
    prefs.setSort(value === SORT_ADDED ? "added" : "taken");
    return;
  }
  if (value === CALENDAR) {
    toggleCalendar();
    return;
  }
  const { keepAll } = status.folder;
  if (value === KEEP_ALL) {
    folders.setKeepAll({ folderId: id, isOn: !keepAll, mobileData: false }, name);
    return;
  }
  if (value === KEEP_MOBILE_DATA && keepAll) {
    folders.setKeepAll(keepAllChange(status.folder, { mobileData: !keepAll.mobileData }), name);
    return;
  }
  if (value === KEEP_VIDEOS_FIRST && keepAll) {
    const videosFirst = keepAll.videosFirst === true ? undefined : true;
    folders.setKeepAll(keepAllChange(status.folder, { videosFirst }), name);
    return;
  }
  if (value === "sharePhotos") {
    sharePhotos.pick(status.folder);
    return;
  }
  if (value === "copyPhotos") {
    copyPhotos.start(ownPhotosIn(id));
    return;
  }
  if (value === "archive") {
    folders.archive(id, name);
    return;
  }
  if (value === "newAlbum") {
    const { blocked } = blocksActor.snapshot().context;
    albumFromAlbum.start({ name, people: peopleToAsk(people, { blocked }) });
    return;
  }
  // The lost phone can still say no: nothing is left here yet, so no sheet promises it is.
  if (value === "leave" && leaveHeld(status.folder)) {
    toast(copy("new_phone.cannot_yet", { name }));
    return;
  }
  if (value === "leave" && isOnlyLookedAt(status.folder)) {
    const sheet =
      status.folder.notice?.kind === "removed"
        ? removedDeleteSheet(name, adminName(status))
        : oldDeleteSheet(name);
    const ok = await confirmAction({
      ...sheet,
      tone: "danger",
    });
    if (ok) void folders.leave({ folderId: id, name, removed: true });
    return;
  }
  if (value === "leave") {
    const { ledByLostPhone } = status.folder;
    if (ledByLostPhone === "yours") return leaveLedByLostPhone(status, { people });
    const g = galleryViewModel(galleryActor.snapshot(), null);
    const inAlbum = photosInScope(g.photos, { kind: "album", id });
    const mine = g.settled ? inAlbum.filter((p) => p.mine) : undefined;
    let shown: LastCopiesShown | undefined = {
      lastCopies: inAlbum.filter(isLastCopyOfOthers).length,
    };
    while (shown !== undefined) {
      const ok = await confirmAction({
        title: copy("album.leave", { name }),
        detail: leaveDetail({
          role: role === "member" ? "member" : "reader",
          adminName: adminName(status),
          mine,
          people,
          shown,
          ledByLostPhone,
        }),
        confirmLabel: copy("album.leave_2"),
        tone: "danger",
      });
      if (!ok) return;
      /**
       * The sheet comes back with the new number when another phone cleared its copy meanwhile. It says so when
       * that could not be checked, and leaving from there leaves.
       */
      shown = await folders.leave({ folderId: id, name, ...shown });
    }
    return;
  }
  if (value === "delete") {
    const others = people.filter((p) => !p.you);
    const gallery = galleryViewModel(galleryActor.snapshot(), null);
    // The status knows one total for both kinds; only the list tells them apart.
    const items = isListShown(gallery)
      ? countItems(photosInScope(gallery.photos, { kind: "album", id }))
      : undefined;
    const sheet = deleteSheet({ name, items, others });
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
  /** The photos and videos this phone added to the album: only those can be copied. */
  own: PhotosToCopy;
  /** The label for picking photos to share or save; undefined when there are none to pick. */
  pickLabel: string | undefined;
  /** The order of the photos; undefined while there are none to sort. */
  sort: PhotoSort | undefined;
  isCalendar?: boolean;
  /** How much of the album this phone has; undefined while the list is not loaded. */
  saved: SavedCount | undefined;
}

/** Nothing in an album of smaller copies on a computer: nobody saves there, and a computer blocks no screenshots. */
function sharingOffText(status: Status) {
  const { isSharingOff, notice, kind } = status.folder;
  if (!isSharingOff || notice) return undefined;
  const name = adminName(status);
  if (kind === undefined) {
    return isStoreApp() ? t("sharing.no_screenshots", { name }) : undefined;
  }
  return isStoreApp()
    ? t("sharing.off_on_phone", { name })
    : t("sharing.off_on_computer", { name });
}

/** Why saving and sharing are missing here. Only the person themselves sees it. */
function sharingOffLine(status: Status) {
  const text = sharingOffText(status);
  if (text === undefined) return nothing;
  return html`<p class="max-w-64 px-3 py-2 text-xs text-muted" data-sharing-off-line>${text}</p>`;
}

function menuButton(status: Status, options: AlbumMenuOptions) {
  const { people, blocked, busy, own, pickLabel, sort, isCalendar = false, saved } = options;
  const isLeaveHeld = leaveHeld(status.folder);
  function heldBack(item: MenuItem): MenuItem {
    if (item.value !== "leave" || !isLeaveHeld) return item;
    return { ...item, danger: false, isApart: true, isHeld: true };
  }
  // Nothing is copied from an Originals album to another album.
  const canCopy = own.ids.length > 0 && !status.folder.pending && !status.folder.kind;
  const copyItem = {
    value: "copyPhotos",
    label: own.videoIds?.length
      ? copy("copy_photos.what_you_added")
      : copy("copy_photos.your_photos"),
    hint: undefined,
    danger: false,
  };
  const all = albumMenuItems(
    status.folder.role,
    Boolean(status.folder.pending),
    isOnlyLookedAt(status.folder),
    status.folder.name,
    // Nobody hears from a phone that was removed.
    status.folder.notice?.kind === "removed" ? 0 : peopleToAsk(people, { blocked }).length,
  );
  // The person archives, leaves and starts albums on their phone; a computer only has them.
  const others = status.folder.keptForPerson ? [] : all.map(heldBack);
  const canPick = pickLabel !== undefined && !status.folder.pending;
  const pickItems: MenuItem[] = canPick
    ? [{ value: "sharePhotos", label: pickLabel, hint: undefined, danger: false }]
    : [];
  const actions: MenuItem[] = [...pickItems, ...(canCopy ? [copyItem] : []), ...others];
  const isOut = Boolean(status.folder.pending) || isOnlyLookedAt(status.folder);
  // What somebody's computer keeps until a day stays as it is.
  const canChooseKeep = !isOut && status.folder.keptForPerson?.endsAt === undefined;
  const keep = !canChooseKeep ? [] : keepItems(status.folder, { saved, isPhone: inNativeShell() });
  // The calendar goes by date taken, whatever the order of the photos.
  const orders = sort === undefined || isCalendar ? [] : sortItems(sort);
  const sorting = sort === undefined ? [] : [...orders, calendarItem(isCalendar)];
  const isFirst = sorting.length + keep.length === 0;
  const entries = [
    ...sorting,
    ...keep,
    ...actions.map((entry, at) => (at === 0 ? { ...entry, isApart: !isFirst } : entry)),
  ];
  // An album without photos on somebody's computer: nothing to choose.
  if (entries.length === 0) return nothing;
  return html`<wa-dropdown
    placement="bottom-end"
    @wa-select=${(e: CustomEvent<{ item: { value: string } }>) =>
      void chooseAlbumAction(e.detail.item.value, status, people)}
  >
    <button
      slot="trigger"
      class="ui-icon-btn ml-1"
      data-album-menu
      aria-label=${copy("album.more_options")}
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
    ${sharingOffLine(status)} ${steadyEntries(entries, (entry) => menuEntry(entry, { busy }))}
  </wa-dropdown>`;
}

/** Says what can be done with the photos of an album once they are picked. */
function pickLabelOf(
  photos: readonly Photo[],
  folder: Pick<FolderSummary, "kind" | "notice" | "keptForPerson" | "isSharingOff">,
): string | undefined {
  const album = albumOptionsOf(folder);
  const canShare = photos.some((photo) => canShareOut(photo, album));
  const canSave = photos.some((photo) => canSaveOut(photo, album));
  if (canShare && canSave) {
    return album.isSharingOff ? copy("share_photos.pick") : copy("share_photos.pick_both");
  }
  if (canSave) {
    return album.isSharingOff ? copy("share_photos.pick_save_own") : copy("share_photos.pick_save");
  }
  return canShare ? copy("share_photos.pick") : undefined;
}

interface AlbumMenuView {
  sort: PhotoSort;
  /** The photos stand as months of days. */
  isCalendar?: boolean;
}

/** The album's ••• menu: how its photos are sorted, and what this phone can do with the whole album. */
export function albumMenu(status: Status, options: AlbumMenuView) {
  const { id } = status.folder;
  return html`${watch(foldersActor, (fs) =>
    watch(blocksActor, (bs) =>
      watch(galleryActor, (g) =>
        watch(friendsActor, (f) =>
          watch(presenceClockActor, (pc) => {
            const { photos, settled } = galleryViewModel(g, null);
            const inAlbum = photosInScope(photos, { kind: "album", id });
            const hasPhotos = inAlbum.length > 0;
            return menuButton(status, {
              sort: hasPhotos ? options.sort : undefined,
              isCalendar: options.isCalendar,
              people: buildPeople(status, [], f.context.friends, pc.context).people,
              blocked: bs.context.blocked,
              busy: !menuReady(foldersViewModel(fs)),
              own: ownPhotosToCopy(photos, { folderId: id }),
              pickLabel: pickLabelOf(inAlbum, status.folder),
              saved: settled || hasPhotos ? countSaved(inAlbum, status.folder.keepAll) : undefined,
            });
          }),
        ),
      ),
    ),
  )}`;
}

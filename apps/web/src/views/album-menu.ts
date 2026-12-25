import type { Photo } from "@justus/core";
import { html } from "lit-html";
import { ref } from "lit-html/directives/ref.js";
import { watch } from "@mantaq/lit";
import { copy } from "../copy/copy";
import { blocksActor } from "../machines/blocks-machine";
import { copyPhotos } from "../machines/copy-photos/copy-photos";
import type { PhotosToCopy } from "../machines/copy-photos/copy-photos-machine";
import { folders, foldersActor, foldersViewModel } from "../machines/folders-machine";
import { friendsActor } from "../machines/friends-machine";
import { galleryActor, galleryViewModel } from "../machines/gallery-machine";
import { presenceClockActor } from "../machines/presence-clock-machine";
import { albumFromAlbum } from "../machines/sharing/album-from-album";
import type { syncViewModel } from "../machines/sync-machine";
import { leaverHolders } from "../utils/holders";
import { type ItemCount, countItems, itemsText } from "../utils/items-text";
import { buildPeople, nameList, type Person } from "../utils/people";
import { photosInScope } from "../utils/photo-scope";
import { peopleToAsk } from "./album-from-album-sheet";
import { confirmAction } from "./confirm";
import { ownPhotosToCopy } from "./copy-photos-sheet";
import { adminName } from "./invite";
import { steadyEntries } from "./steady-menu";

type Status = NonNullable<ReturnType<typeof syncViewModel>["status"]>;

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
  const count = itemsText(countItems(mine));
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
    return [...starts, { value: "delete", label: copy("album.delete_album"), danger: true }];
  }
  if (removed)
    return [archive, { value: "leave", label: copy("album.delete_from_this_phone"), danger: true }];
  return [...starts, { value: "leave", label: copy("album.leave_album"), danger: true }];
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

function ownPhotosIn(folderId: string): PhotosToCopy {
  const { photos } = galleryViewModel(galleryActor.snapshot(), null);
  return ownPhotosToCopy(photos, { folderId });
}

async function chooseAlbumAction(value: string, status: Status, people: readonly Person[]) {
  const { id, name, role } = status.folder;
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
    const gallery = galleryViewModel(galleryActor.snapshot(), null);
    // The status knows one total for both kinds; only the list tells them apart.
    // A reload keeps the list already shown, so its count stays.
    const listShown =
      gallery.settled || (gallery.state === "loadingPhotos" && gallery.photos.length > 0);
    const items = listShown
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
  archived: boolean;
  /** The photos and videos this phone added to the album: only those can be copied. */
  own: PhotosToCopy;
}

function menuButton(status: Status, options: AlbumMenuOptions) {
  const { people, blocked, busy, archived, own } = options;
  const canCopy = own.ids.length > 0 && !archived && !status.folder.pending;
  const copyItem = {
    value: "copyPhotos",
    label: own.videoIds?.length
      ? copy("copy_photos.what_you_added")
      : copy("copy_photos.your_photos"),
    hint: undefined,
    danger: false,
  };
  const others = albumMenuItems(
    status.folder.role,
    // An album handed over in an earlier version is no longer this phone's to delete.
    Boolean(status.folder.pending) || status.folder.handingOver !== undefined,
    status.folder.notice?.kind === "removed",
    archived,
    status.folder.name,
    peopleToAsk(people, { blocked }).length,
  );
  const items = canCopy ? [copyItem, ...others] : others;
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
    ${steadyEntries(
      items,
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

/** The album's ••• menu: what this phone can do with the whole album. */
export function albumMenu(status: Status) {
  const { id } = status.folder;
  return html`${watch(foldersActor, (fs) =>
    watch(blocksActor, (bs) =>
      watch(galleryActor, (g) =>
        watch(friendsActor, (f) =>
          watch(presenceClockActor, (pc) => {
            const list = foldersViewModel(fs);
            return menuButton(status, {
              people: buildPeople(status, [], f.context.friends, pc.context).people,
              blocked: bs.context.blocked,
              busy: !menuReady(list),
              archived: list.archived.some((album) => album.id === id),
              own: ownPhotosToCopy(galleryViewModel(g, null).photos, { folderId: id }),
            });
          }),
        ),
      ),
    ),
  )}`;
}

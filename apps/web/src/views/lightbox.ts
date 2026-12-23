import { html, nothing } from "lit-html";
import { when } from "lit-html/directives/when.js";
import { watch } from "@mantaq/lit";
import { copyPhotos } from "../machines/copy-photos/copy-photos";
import { photosToCopy } from "./copy-photos-sheet";
import type { Photo, SyncStatus } from "@justus/core";
import {
  gallery,
  photoDeleted,
  photoNotDeleted,
  samePhoto,
  galleryActor,
  galleryViewModel,
  photoKey,
} from "../machines/gallery-machine";
import { photoSwap, tileOf } from "./album-transition";
import { lightboxActor, lightboxEvents } from "../machines/lightbox-machine";
import { formatFullDate, formatRelative } from "../utils/time";
import { takenTime } from "../utils/photo-scope";
import { memberColor } from "../utils/palette";
import { confirmAction } from "./confirm";
import { openReportSheet } from "./report-sheet";
import { foldersActor } from "../machines/folders-machine";
import { canRemove, roleFor, whyNoDelete } from "../utils/can-remove";
import { toast } from "./toast";
import { deleteDetail, deletedMessage, videoDeleteDetail } from "../utils/holders";
import { presenceClockActor } from "../machines/presence-clock-machine";
import type { PresenceClock } from "../utils/presence";
import { buildPeople } from "../utils/people";
import { videoSize } from "../utils/video-words";
import { isPageZoomed, resetPageZoom, watchPageZoom } from "../utils/page-zoom";
import { friendsActor } from "../machines/friends-machine";
import { syncActor } from "../machines/sync-machine";
import { photoViewer } from "#design/components/photo-viewer.ts";
import { knownAdminName } from "./invite";
import { isVideoPhoto, videoPlayer } from "./video-player";
import { openVideos } from "../video/open-video";
import { closeButton } from "../video/player-focus";
import { isLinuxComputer, videoBrowser } from "../video/this-browser";
import { holdersRow, holdersSheet, closeHolders } from "./photo-holders";
import { viewerBack } from "./viewer-back";
import { pageHold } from "../machines/router-machine";

import { copy, t } from "../copy/copy";
/** Full-screen photo detail. The open photo lives in the lightbox machine. */

export function openLightbox(photo: Photo, within?: Photo[]): void {
  photoSwap(photoKey(photo), "open", () =>
    lightboxActor.send(lightboxEvents.opened.create({ photo, within })),
  );
}

export function closeLightbox(): void {
  const open = lightboxActor.snapshot().context.photo;
  const close = () => lightboxActor.send(lightboxEvents.closed.create());
  if (open === undefined) return close();
  photoSwap(photoKey(open), "close", close);
}

/** Steps through the grid the lightbox was opened from, else every photo. */
export function step(dir: 1 | -1): void {
  const photos =
    lightboxActor.snapshot().context.sequence ?? galleryActor.snapshot().context.photos;
  lightboxActor.send(lightboxEvents.stepped.create({ dir, photos }));
}

// A photo deleted elsewhere must not stay open: tell the lightbox whenever the album's list is replaced.
let lastPhotos = galleryActor.snapshot().context.photos;
galleryActor.on("change", {
  fn: (s) => {
    if (s.context.photos === lastPhotos) return;
    lastPhotos = s.context.photos;
    if (lightboxActor.snapshot().context.photo) {
      lightboxActor.send(lightboxEvents.photoListChanged.create({ photos: s.context.photos }));
    }
  },
});

const videos = openVideos(videoBrowser(() => document));

// Closing, stepping, deleting and a photo deleted elsewhere all end here: the open video stops with its photo.
let videoKey: string | undefined;
lightboxActor.on("change", {
  fn: (s) => {
    const photo = s.context.photo;
    const key = photo && photoKey(photo);
    if (key !== videoKey) videos.closeVideo();
    videoKey = key;
    if (photo) videos.photoRefreshed(photo);
  },
});

// A swipe must not also fire the photo's click (browsers synthesize a
// click after touchend on the touched element).
let suppressClickUntil = 0;
// Module scope: a status update re-renders the body mid-swipe and must not drop the gesture.
let touchStart: { x: number; y: number; zoomed: boolean } | undefined;
// A gesture that ever had a second finger is a pinch, never a swipe.
let pinched = false;
// Pinch zoom of the page: while zoomed, a one-finger swipe pans the photo and never steps or closes it.
function pageZoomed(): boolean {
  return isPageZoomed(window.visualViewport ?? undefined);
}

const MENU_OR_DIALOG = "wa-dropdown[open], wa-dialog[open], dialog[open]";
// A tap that only closes the ⋮ menu must not hide the controls: the menu is still open at pointerdown.
let pressStartedOverMenu = false;

function notePress() {
  pressStartedOverMenu = document.querySelector(MENU_OR_DIALOG) !== null;
}

function tapPhoto() {
  if (Date.now() < suppressClickUntil || pressStartedOverMenu) return;
  lightboxActor.send(lightboxEvents.photoTapped.create());
}

/** Hidden controls cannot take focus, so using the keyboard brings them back. */
function useKeyboard() {
  lightboxActor.send(lightboxEvents.keyUsed.create());
}

function pressEscape() {
  if (document.querySelector(MENU_OR_DIALOG)) return;
  if (lightboxActor.snapshot().path[0] === "showingWhoHasThisPhoto") closeHolders();
  else closeLightbox();
}

/** Closes the menu, sheet or question over the viewer the way Escape does; false when there is none. */
function closeTopLayer(): boolean {
  const layer = [...document.querySelectorAll(MENU_OR_DIALOG)].at(-1);
  if (layer === undefined) {
    return false;
  }
  if (layer instanceof HTMLDialogElement) {
    layer.dispatchEvent(new Event("cancel", { cancelable: true }));
    return true;
  }
  Object.assign(layer, { open: false });
  return true;
}

if (typeof window !== "undefined") {
  const back = viewerBack({
    history,
    isViewerOpen: () => lightboxActor.snapshot().context.photo !== undefined,
    closeViewer: closeLightbox,
    closeTopLayer,
    afterMove: (run) => void setTimeout(run),
    pageHold,
  });
  window.addEventListener("popstate", back.historyMoved);
  lightboxActor.on("change", { fn: back.matchHistory });
  // A reload with a photo open starts on its entry with the photo closed.
  back.matchHistory();
}

// The web unit suite runs in node (no DOM) and must stay import-safe, so only
// wire the global key handler where a document exists. The handler no-ops when
// no photo is open.
if (typeof document !== "undefined") {
  watchPageZoom(window.visualViewport ?? undefined, document.documentElement);
  document.addEventListener("keydown", (e) => {
    if (document.querySelector(MENU_OR_DIALOG)) return;
    if (!lightboxActor.snapshot().context.photo) return;
    if (e.key === "Escape") return pressEscape();
    if (lightboxActor.snapshot().path[0] === "showingWhoHasThisPhoto") return;
    // The arrows step without bringing hidden controls back.
    if (e.key === "ArrowLeft") return step(-1);
    if (e.key === "ArrowRight") return step(1);
    useKeyboard();
  });
}

/** Everyone in the album the photo is in, when it is the open one; none otherwise. */
function peopleIn(
  status: SyncStatus | null | undefined,
  folderId: string | undefined,
  clock: PresenceClock,
) {
  if (!status || status.folder.id !== folderId) return [];
  return buildPeople(status, [], friendsActor.snapshot().context.friends, clock).people;
}

// One failure listener per photo: a later delete's window must not cancel an earlier delete's "couldn't delete" toast.
const failureListeners = new Map<string, () => void>();

/** Opens the report sheet about someone else's photo; the source is the adder's drive key. */
function reportPhoto(photo: Photo) {
  if (photo.folderId === undefined) return;
  const status = syncActor.snapshot().context.status;
  const identity = status?.members.find((m) => m.key === photo.member.key)?.identity ?? "";
  openReportSheet({
    folderId: photo.folderId,
    about: { driveKey: photo.member.key, photoId: photo.id },
    name: photo.member.name,
    identity,
  });
}

export async function deleteFromLightbox(photo: Photo) {
  if (gallery.state() === "removingPhoto") return;
  // A delete confirmed during a reload is already waiting: a second would replace it.

  if (galleryActor.snapshot().context.pendingRemove) return;
  const item = isVideoPhoto(photo) ? "video" : "photo";
  const ok = await confirmAction({
    title: copy("lightbox.delete", { name: photo.name }),
    detail: isVideoPhoto(photo) ? videoDeleteDetail(photo) : deleteDetail(photo.holders),
    confirmLabel: copy("lightbox.delete_2"),
    tone: "danger",
  });
  if (!ok) return;
  const now = Date.now(); // who was off when the person confirmed
  const holders = (galleryActor.snapshot().context.photos.find((p) => samePhoto(p, photo)) ?? photo)
    .holders;
  // The photo leaves the album's list now; the album is told only when the Undo window closes.
  gallery.holdRemove(photo.id, photo.folderId);
  let sent = false;
  // The hold ends with Undo or a new pick of the photo. A later delete holds it again: this toast's own is over.
  let undone = false;
  closeLightbox();
  const { friends } = friendsActor.snapshot().context;
  const dismissToast = toast(deletedMessage(photo.name, holders, friends, now, item), {
    action: {
      label: copy("albums.undo"),
      run: () => gallery.undoRemove(photo.id, photo.folderId),
    },
    // Undo takes the hold out first, so a window closed after Undo sends nothing.
    onClose: () => {
      if (undone) return;
      // A toast may report its close more than once; the delete goes out once.
      if (sent) return;
      sent = true;
      const key = photoKey(photo);
      failureListeners.get(key)?.();
      const off = galleryActor.on("output", {
        fn: (e) => {
          if (photoDeleted.is(e) && samePhoto(e.payload, photo)) {
            off();
            failureListeners.delete(key);
          } else if (photoNotDeleted.is(e) && samePhoto(e.payload, photo)) {
            off();
            failureListeners.delete(key);
            toast(copy("lightbox.couldn_t_delete_try_again", { name: photo.name }));
          }
        },
      });
      failureListeners.set(key, off);
      removeWhenFree(photo);
    },
  });
  const stopWatching = galleryActor.on("change", {
    fn: () => {
      if (isHeld(photo)) return;
      stopWatching();
      undone = true;
      dismissToast();
    },
  });
}

/** Whether the photo's delete is held and not taken back. */
function isHeld(photo: Photo): boolean {
  return galleryActor.snapshot().context.heldRemoves.some((held) => samePhoto(held, photo));
}

/**
 * The album takes one delete at a time, and none while photos are added: a window that closes meanwhile waits, so
 * its photo is not left hidden. A photo picked again before then keeps its place, and nothing is sent.
 */
function removeWhenFree(photo: Photo) {
  const busy = () =>
    ["removingPhoto", "addingPhotos"].includes(gallery.state()) ||
    galleryActor.snapshot().context.pendingRemove !== null;
  if (!busy()) {
    gallery.remove(photo.id, photo.folderId);
    return;
  }
  const off = galleryActor.on("change", {
    fn: () => {
      if (isHeld(photo) && busy()) return;
      off();
      if (!isHeld(photo)) return;
      gallery.remove(photo.id, photo.folderId);
    },
  });
}

/** A video comes only when it is played, so its size counts. High is named, since it is why a video is larger than others. */
function videoSizeLine(photo: Photo) {
  if (!isVideoPhoto(photo)) {
    return nothing;
  }
  const size = videoSize(photo.size);
  const isHigh = photo.video.quality === "high";
  const line = isHigh ? t("lightbox.size_high", { size }) : t("lightbox.size", { size });
  return html`<div class="mt-0.5 text-xs text-muted" data-video-size>${line}</div>`;
}

function lightboxBody(
  photo: Photo,
  people: ReturnType<typeof peopleIn>,
  hidden: boolean,
  now: number,
) {
  const adderFill = memberColor(people.find((p) => p.key === photo.member.key)?.color);
  function onTouchStart(touchEvent: TouchEvent) {
    pinched = touchEvent.touches.length > 1;
    const firstTouch = touchEvent.touches[0];
    touchStart = pinched
      ? undefined
      : { x: firstTouch.clientX, y: firstTouch.clientY, zoomed: pageZoomed() };
  }
  function onTouchEnd(touchEvent: TouchEvent) {
    const start = touchStart;
    const wasPinched = pinched;
    touchStart = undefined;
    if (touchEvent.touches.length === 0) pinched = false;
    // A pinch can end in a click on the photo; the click must not toggle the controls.
    if (wasPinched) suppressClickUntil = Date.now() + 350;
    const gestureIgnored = start === undefined || wasPinched || start.zoomed || pageZoomed();
    if (gestureIgnored) return;
    const endTouch = touchEvent.changedTouches[0];
    const deltaX = endTouch.clientX - start.x;
    const deltaY = endTouch.clientY - start.y;
    const isHorizontalSwipe = Math.abs(deltaX) > 48 && Math.abs(deltaX) > Math.abs(deltaY) * 1.5;
    const isDownwardSwipe = deltaY > 80 && deltaY > Math.abs(deltaX);
    if (isHorizontalSwipe) {
      suppressClickUntil = Date.now() + 350;
      step(deltaX < 0 ? 1 : -1);
    } else if (isDownwardSwipe) {
      closeLightbox();
    }
  }
  const info = html`
    <div class="flex items-center justify-between gap-3">
      <div class="min-w-0">
        <div class="mt-0.5 flex items-center gap-1.5 text-xs text-muted">
          <span
            class=${
              adderFill === undefined
                ? "inline-block h-2.5 w-2.5 rounded-full border border-muted bg-surface"
                : "inline-block h-2.5 w-2.5 rounded-full"
            }
            style=${adderFill === undefined ? nothing : `background:${adderFill};`}
          ></span>
          <span class="truncate">${photo.member.name}</span>
          <span>·</span>
          <span title="${formatFullDate(photo.addedAt)}"
            >${t("lightbox.added", { when: formatRelative(photo.addedAt) })}</span
          >
        </div>
        ${
          photo.takenAt
            ? html`<div class="mt-0.5 text-xs text-muted">
                ${t("lightbox.taken", { date: formatFullDate(takenTime(photo)) })}
              </div>`
            : null
        }
        ${videoSizeLine(photo)}
        ${watch(foldersActor, (f) => {
          const why = whyNoDelete(
            photo,
            f.context.folders.find((x) => x.id === photo.folderId),
          );
          if (why === undefined) return null;
          return html`<div class="mt-0.5 text-xs text-muted">
            ${why === "viewer" ? t("lightbox.who_deletes_viewer") : t("lightbox.who_deletes_adder_admin")}
          </div>`;
        })}
      </div>
      ${watch(foldersActor, (f) => {
        const removable = canRemove(photo, roleFor(photo, f.context.folders));
        const reportable = !photo.mine && photo.folderId !== undefined;
        const { folderId } = photo;
        const copyable = photo.mine === true && folderId !== undefined;
        return removable || reportable || copyable
          ? watch(galleryActor, (s) => {
              const removing = galleryViewModel(s, null).state === "removingPhoto";
              return html`<wa-dropdown
                placement="top-end"
                @wa-select=${(e: CustomEvent<{ item: { value: string } }>) => {
                  if (e.detail.item.value === "delete") void deleteFromLightbox(photo);
                  if (e.detail.item.value === "report") reportPhoto(photo);
                  if (e.detail.item.value === "copy" && copyable) {
                    copyPhotos.start(photosToCopy([photo], { folderId }));
                  }
                }}
              >
                <button
                  slot="trigger"
                  class="ui-icon-btn"
                  aria-label=${copy("lightbox.more_options")}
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
                ${
                  copyable
                    ? html`<wa-dropdown-item value="copy">${copy("copy_photos.one_photo")}</wa-dropdown-item>`
                    : nothing
                }
                ${
                  reportable
                    ? html`<wa-dropdown-item value="report">${copy("lightbox.report")}</wa-dropdown-item>`
                    : nothing
                }
                ${
                  removable
                    ? html`<wa-dropdown-item value="delete" variant="danger" ?disabled=${removing}>
                  <svg
                    slot="icon"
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
                    <path d="M3 6h18" />
                    <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
                    <path d="M10 11v6" />
                    <path d="M14 11v6" />
                  </svg>
                  ${removing ? copy("lightbox.deleting") : copy("lightbox.delete_2")}
                </wa-dropdown-item>`
                    : nothing
                }
              </wa-dropdown>`;
            })
          : nothing;
      })}
    </div>
    ${holdersRow(photo, now)}
  `;
  const player = isVideoPhoto(photo)
    ? videoPlayer(photo, {
        open: videos.openVideoFor(photo),
        onEscape: pressEscape,
        isLinuxComputer: isLinuxComputer(navigator.userAgent),
      })
    : undefined;
  // Nothing covers a video, so its controls never need to hide.
  const controls = hidden && player === undefined ? "hidden" : "shown";
  return html`
    <div
      class="fixed inset-0 z-30"
      data-lightbox
      role="dialog"
      aria-label=${photo.name}
      @pointerdown=${notePress}
      @touchstart=${onTouchStart}
      @touchend=${onTouchEnd}
      @focusin=${useKeyboard}
    >
      ${photoViewer({
        src: photo.url,
        placeholder: photo.thumbUrl,
        alt: photo.name,
        controls,
        closeLabel: copy("lightbox.close"),
        onClose: () => closeLightbox(),
        previous: { label: copy("lightbox.previous_photo"), onClick: () => step(-1) },
        next: { label: copy("lightbox.next_photo"), onClick: () => step(1) },
        info,
        onPhotoTap: tapPhoto,
        player,
      })}
    </div>
  `;
}

/** A tile partly on screen takes focus where it is: scrolling it fully into view would move it. */
function focusTile(key: string): void {
  const tile = tileOf(key);
  if (!tile) return;
  const box = tile.getBoundingClientRect();
  tile.focus({ preventScroll: box.bottom > 0 && box.top < window.innerHeight });
}

// The viewer is a dialog: focus goes to Close on open and back to the photo's tile on close.
let shownKey: string | undefined;
lightboxActor.on("change", {
  fn: (s) => {
    const photo = s.context.photo;
    const key = shownKey;
    if (photo && key === undefined) {
      queueMicrotask(() => closeButton(document)?.focus());
    }
    if (!photo && key !== undefined) {
      queueMicrotask(() => focusTile(key));
    }
    const nextKey = photo ? photoKey(photo) : undefined;
    // An open photo that closes or gives way to another leaves the page unzoomed.
    const photoLeft = key !== undefined && nextKey !== key;
    if (photoLeft) resetPageZoom(window.visualViewport ?? undefined, { doc: document });
    shownKey = nextKey;
  },
});

/** The holders sheet, with the album and Admin names a removed phone's note needs. */
interface HoldersSheetOptions {
  photo: Photo;
  status: SyncStatus | undefined;
}
function holdersSheetFor(options: HoldersSheetOptions) {
  const { photo, status } = options;
  return watch(foldersActor, (f) =>
    holdersSheet(photo, {
      yourName: status?.name ?? "",
      friends: friendsActor.snapshot().context.friends,
      album: f.context.folders.find((x) => x.id === photo.folderId)?.name ?? "",
      admin: status?.folder.id === photo.folderId ? knownAdminName(status) : "",
    }),
  );
}

export function lightboxView() {
  return watch(lightboxActor, (s) => {
    const photo = s.context.photo;
    if (!photo) return null;
    return watch(syncActor, (sync) =>
      watch(presenceClockActor, (pc) => {
        const people = peopleIn(sync.context.status, photo.folderId, pc.context);
        const body = lightboxBody(photo, people, s.path[0] === "showingPhotoAlone", pc.context.now);
        const sheet = when(s.path[0] === "showingWhoHasThisPhoto", () =>
          holdersSheetFor({ photo, status: sync.context.status ?? undefined }),
        );
        return html`${body}${sheet}`;
      }),
    );
  });
}

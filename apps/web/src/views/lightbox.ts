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
import { isPageZoomed, resetPageZoom, watchPageZoom } from "../utils/page-zoom";
import { friendsActor } from "../machines/friends-machine";
import { syncActor } from "../machines/sync-machine";
import { photoViewer } from "#design/components/photo-viewer.ts";
import { knownAdminName } from "./invite";
import { isOnVideoControls, isVideoPhoto, videoPlayer } from "./video-player";
import { viewerDrag } from "./viewer-drag";
import { FullPhotoState, FullPhotoView, neighbourOf, retryOpenPhoto, viewerSlides } from "./viewer-slides";
import { fullPhotoEvents, fullPhotoMachine } from "../machines/photo/full-photo-machine";
import { isFullPhotoState } from "../machines/photo/is-full-photo-state";
import { isHeldHere, isHolderConnected } from "../utils/video-words";
import { openVideos } from "../video/open-video";
import { closeButton } from "../video/player-focus";
import { isLinuxComputer, videoBrowser } from "../video/this-browser";
import { closeDetails, detailsButton, detailsSheet, notHereYet } from "./photo-holders";
import { viewerBack } from "./viewer-back";
import { kidModeActor } from "../kid-mode/kid-mode";
import { isKidModeOn } from "../machines/kid-mode-machine";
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

/** The grid the lightbox was opened from, else every photo. */
function openSequence(): Photo[] {
  return lightboxActor.snapshot().context.sequence ?? galleryActor.snapshot().context.photos;
}

export function step(dir: 1 | -1): void {
  lightboxActor.send(lightboxEvents.stepped.create({ dir, photos: openSequence() }));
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

// Module scope: a status update re-renders the body mid-swipe and must not drop the gesture.
const drag = viewerDrag({
  stage: () => document.querySelector<HTMLElement>("[data-viewer-stage]") ?? undefined,
  hasNeighbour: (direction) => {
    const { photo } = lightboxActor.snapshot().context;
    const sequence = openSequence();
    return photo !== undefined && neighbourOf(photo, { sequence, direction }) !== undefined;
  },
  step,
  close: closeLightbox,
  isLeftAlone,
  now: () => performance.now(),
});

/** While the page is zoomed, one finger pans the photo. A video full screen or under a finger on its scrubber keeps the touch. */
function isLeftAlone(touchEvent: TouchEvent): boolean {
  if (isPageZoomed(window.visualViewport ?? undefined) || document.fullscreenElement) {
    return true;
  }
  const isStart = touchEvent.type === "touchstart";
  return isStart && isOnVideoControls(touchEvent.target, touchEvent.touches[0].clientY);
}

const touchStart = { handleEvent: drag.touchStarted, passive: true };

/** The click that ends a drag or a pinch presses nothing: not the picture, and not a play button under the finger. */
const lateClick = {
  handleEvent: (event: Event) => {
    const isOnPicture =
      event.target instanceof Element && event.target.closest("[data-part=photo]");
    if (!isOnPicture || !drag.isLateClick()) return;
    event.preventDefault();
    event.stopPropagation();
  },
  capture: true,
};

const MENU_OR_DIALOG = "wa-dropdown[open], wa-dialog[open], dialog[open]";
// A tap that only closes the ⋮ menu must not hide the controls: the menu is still open at pointerdown.
let pressStartedOverMenu = false;

// A press moves focus too, and must not count as the keyboard.
let isPressing = false;
let isMouse = false;

function notePress(event: PointerEvent) {
  pressStartedOverMenu = document.querySelector(MENU_OR_DIALOG) !== null;
  isPressing = true;
  isMouse = event.pointerType === "mouse";
}

function tapPhoto(event: MouseEvent) {
  if (pressStartedOverMenu || isForVideo(event)) return;
  lightboxActor.send(lightboxEvents.photoTapped.create());
}

/** A press on play, on the video's own controls, or with a mouse on a video that has them, where it plays and pauses. */
function isForVideo(event: MouseEvent): boolean {
  const { target, clientY } = event;
  if (target instanceof Element && target.closest("button")) return true;
  const isOnVideo = target instanceof HTMLVideoElement && target.controls;
  return isOnVideo && (isMouse || isOnVideoControls(target, clientY));
}

/** Hidden controls cannot take focus, so using the keyboard brings them back. */
function useKeyboard() {
  isPressing = false;
  lightboxActor.send(lightboxEvents.keyUsed.create());
}

function focusMoved() {
  if (!isPressing) useKeyboard();
}

function pressEscape() {
  if (document.querySelector(MENU_OR_DIALOG)) return;
  if (lightboxActor.snapshot().path[0] === "showingDetails") closeDetails();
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
    if (lightboxActor.snapshot().path[0] === "showingDetails") return;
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

interface LightboxBodyOptions {
  people: ReturnType<typeof peopleIn>;
  /** The grid the photo was opened from. */
  sequence: readonly Photo[];
  isHidden: boolean;
  isKidMode: boolean;
  now: number;
  /** Where the open photo's full copy stands. */
  fullPhoto: FullPhotoView;
}

/** What a person can do with the open photo: its details, and copy, report or delete behind the dots. */
function viewerActions(photo: Photo) {
  return html`<div class="flex shrink-0 items-center gap-1">
      ${detailsButton()}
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
      </div>`;
}

function lightboxBody(photo: Photo, options: LightboxBodyOptions) {
  const { people, sequence, isHidden, isKidMode, now, fullPhoto } = options;
  const actions = isKidMode ? nothing : viewerActions(photo);
  const adderFill = memberColor(people.find((p) => p.key === photo.member.key)?.color);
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
        ${notHereYet(photo, now)}
      </div>
      ${actions}
    </div>
  `;
  const player = isVideoPhoto(photo)
    ? videoPlayer(photo, {
        open: videos.openVideoFor(photo),
        onEscape: pressEscape,
        isLinuxComputer: isLinuxComputer(navigator.userAgent),
      })
    : undefined;
  const picture = viewerSlides(photo, { sequence, player, fullPhoto });
  const controls = isHidden ? "hidden" : "shown";
  return html`
    <div
      class="fixed inset-0 z-30"
      data-lightbox
      role="dialog"
      aria-label=${photo.name}
      @pointerdown=${notePress}
      @click=${lateClick}
      @touchstart=${touchStart}
      @focusin=${focusMoved}
    >
      ${photoViewer({
        src: photo.url,
        alt: photo.name,
        picture,
        controls,
        closeLabel: copy("lightbox.close"),
        onClose: () => closeLightbox(),
        previous: { label: copy("lightbox.previous_photo"), onClick: () => step(-1) },
        next: { label: copy("welcome.next"), onClick: () => step(1) },
        info,
        onPhotoTap: tapPhoto,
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

/** The full copy of the open photo: one machine, told what the viewer shows. Its 500 ms wait and retries run here. */
function createFullPhotoActor() {
  const actor = fullPhotoMachine.create();
  let waitTimer: ReturnType<typeof setTimeout> | undefined;
  let shownKey = "";
  let shownRetries = 0;
  actor.on("change", {
    fn: (s) => {
      const at = s.path[0];
      const { id, retries } = s.context;
      const key = `${at}|${id}|${retries}`;
      if (key === shownKey) return;
      shownKey = key;
      clearTimeout(waitTimer);
      if (at === "gettingFull" && id !== undefined) {
        waitTimer = setTimeout(() => actor.send(fullPhotoEvents.waited.create({ id })), 500);
      }
      if (retries > shownRetries) queueMicrotask(() => retryOpenPhoto(document));
      shownRetries = retries;
    },
  });
  return actor;
}
const fullPhotoActor = createFullPhotoActor();
const fullPhotoCallbacks = {
  drawn: (id: string) => fullPhotoActor.send(fullPhotoEvents.drawn.create({ id })),
  failed: (id: string) => fullPhotoActor.send(fullPhotoEvents.failed.create({ id })),
};
function fullPhotoStateOf(name: string | undefined): FullPhotoState {
  return isFullPhotoState(name) ? name : "nothingOpen";
}

let fullShownConnected = false;
/** Tells the machine that the open photo was opened or closed, or that a phone holding it connected. */
interface TellFullPhotoOptions {
  changed: boolean;
}
function tellFullPhoto(photo: Photo | undefined, options: TellFullPhotoOptions): void {
  const { changed } = options;
  const open = photo !== undefined && !isVideoPhoto(photo) ? photo : undefined;
  const connected = open !== undefined && isHolderConnected(open);
  if (changed) {
    if (open !== undefined) {
      fullPhotoActor.send(fullPhotoEvents.photoOpened.create({ id: photoKey(open), isHere: isHeldHere(open) }));
    } else {
      fullPhotoActor.send(fullPhotoEvents.closed.create());
    }
  } else if (connected && !fullShownConnected) {
    fullPhotoActor.send(fullPhotoEvents.holderConnected.create());
  }
  fullShownConnected = connected;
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
    if (nextKey !== undefined && nextKey !== key) queueMicrotask(() => retryOpenPhoto(document));
    tellFullPhoto(photo, { changed: nextKey !== key });
    // An open photo that closes or gives way to another leaves the page unzoomed.
    const photoLeft = key !== undefined && nextKey !== key;
    if (photoLeft) resetPageZoom(window.visualViewport ?? undefined, { doc: document });
    shownKey = nextKey;
  },
});

/** The details sheet, with the album and Admin names a removed phone's note needs. */
interface DetailsSheetOptions {
  photo: Photo;
  now: number;
  status: SyncStatus | undefined;
}
function detailsSheetFor(options: DetailsSheetOptions) {
  const { photo, now, status } = options;
  return watch(foldersActor, (f) => {
    const album = f.context.folders.find((x) => x.id === photo.folderId);
    const who = {
      yourName: status?.name ?? "",
      friends: friendsActor.snapshot().context.friends,
      album: album?.name ?? "",
      admin: status?.folder.id === photo.folderId ? knownAdminName(status) : "",
      noDelete: whyNoDelete(photo, album),
    };
    return detailsSheet(photo, who, now);
  });
}

export function lightboxView() {
  return watch(lightboxActor, (s) => {
    const photo = s.context.photo;
    if (!photo) return null;
    return watch(syncActor, (sync) =>
      watch(kidModeActor, (kid) =>
        watch(presenceClockActor, (pc) =>
          watch(fullPhotoActor, (fp) => {
            const people = peopleIn(sync.context.status, photo.folderId, pc.context);
            const body = lightboxBody(photo, {
              people,
              sequence: openSequence(),
              isHidden: s.path[0] === "showingPhotoAlone",
              isKidMode: isKidModeOn(kid),
              now: pc.context.now,
              fullPhoto: {
                state: fullPhotoStateOf(fp.path[0]),
                id: fp.context.id ?? "",
                ...fullPhotoCallbacks,
              },
            });
            const sheet = when(s.path[0] === "showingDetails", () =>
              detailsSheetFor({
                photo,
                now: pc.context.now,
                status: sync.context.status ?? undefined,
              }),
            );
            return html`${body}${sheet}`;
          }),
        ),
      ),
    );
  });
}

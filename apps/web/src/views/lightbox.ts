import { html, nothing, svg, type TemplateResult } from "lit-html";
import { live } from "lit-html/directives/live.js";
import { when } from "lit-html/directives/when.js";
import { watch } from "@mantaq/lit";
import { copyPhotos } from "../machines/copy-photos/copy-photos";
import { photosToCopy } from "./copy-photos-sheet";
import type { FolderSummary, Photo, SyncStatus } from "@justus/core";
import {
  gallery,
  photoDeleted,
  photoNotDeleted,
  samePhoto,
  galleryActor,
  galleryViewModel,
  photoKey,
} from "../machines/gallery-machine";
import { photoSwap } from "./album-transition";
import { lightboxActor, lightboxEvents } from "../machines/lightbox-machine";
import { formatFullDate, formatRelative } from "../utils/time";
import { memberColor } from "../utils/palette";
import { confirmAction } from "./confirm";
import { openReportSheet } from "./report-sheet";
import { viewerInfo } from "./share-photos-view";
import {
  canSaveOut,
  canShareOut,
  albumOptionsOf,
  type AlbumOptions,
  pickOf,
  sharePhotos,
} from "../machines/share-photos/share-photos";
import { isStoreApp } from "../utils/is-store-app";
import { folders, foldersActor, foldersViewModel } from "../machines/folders-machine";
import { coverKeyOf } from "../cover-photo/cover-photo";
import { canRemove, roleFor, whyNoDelete } from "../utils/can-remove";
import { hasOwnComputers } from "../machines/own-computer/own-computers";
import { isOnlyLookedAt } from "../utils/only-looked-at";
import { toast } from "./toast";
import { watchAlbumOnComputers } from "./own-computers/album-on-computers";
import { deleteDetail, deletedMessage, videoDeleteDetail } from "../utils/holders";
import { presenceClockActor } from "../machines/presence-clock-machine";
import type { PresenceClock } from "../utils/presence";
import { buildPeople } from "../utils/people";
import { isPageZoomed, resetPageZoom, watchPageZoom } from "../utils/page-zoom";
import { friendsActor } from "../machines/friends-machine";
import { syncActor } from "../machines/sync-machine";
import { photoViewer } from "#design/components/photo-viewer.ts";
import { isOnVideoControls, isVideoPhoto, videoPlayer } from "./video-player";
import { viewerDrag } from "./viewer-drag";
import { neighbourOf, retryOpenPhoto, viewerSlides } from "./viewer-slides";
import { openFullPhoto, tellFullPhoto } from "./full-photo";
import { openVideos } from "../video/open-video";
import { closeButton } from "../video/player-focus";
import { isLinuxComputer, videoBrowser } from "../video/this-browser";
import { closeDetails, detailsSheet, notHereYet, openDetails } from "./photo-holders";
import { steadyEntries } from "./steady-menu";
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

/** A screen reader can press these with the ⋮ menu open. The menu closes first, or it would keep this photo's items for the next one. */
function stepByButton(dir: 1 | -1): void {
  Object.assign(document.querySelector("wa-dropdown[open]") ?? {}, { open: false });
  step(dir);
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

/** While the page is zoomed, one finger pans the photo. A video full screen or under a finger on its scrubber keeps the touch, and so does the open ⋮ menu. */
function isLeftAlone(touchEvent: TouchEvent): boolean {
  if (isPageZoomed(window.visualViewport ?? undefined) || document.fullscreenElement) {
    return true;
  }
  if (touchEvent.type !== "touchstart") return false;
  const { target } = touchEvent;
  if (target instanceof Element && target.closest("wa-dropdown[open]")) return true;
  return isOnVideoControls(target, touchEvent.touches[0].clientY);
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
  // Its own delete is on its way already. That of another photo does not hold this one back: `removeWhenFree` waits.
  if (isHeld(photo)) return;
  // What somebody else added goes from the person's computer at once.
  const canBeOnComputer = photo.mine === true && hasOwnComputers();
  const ok = await confirmAction({
    title: copy("lightbox.delete", { name: photo.name }),
    detail: isVideoPhoto(photo)
      ? videoDeleteDetail(photo, { canBeOnComputer })
      : deleteDetail(photo.holders, { canBeOnComputer }),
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
  const dismissToast = toast(deletedMessage(photo.name, holders, friends, now), {
    action: {
      label: copy("albums.undo"),
      run: () => {
        gallery.undoRemove(photo.id, photo.folderId);
        // Undo goes with its toast, so focus goes to the photo's tile, unless another photo is open over it.
        if (lightboxActor.snapshot().context.photo) return;
        queueMicrotask(() => focusTile(photoKey(photo), []));
      },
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
 * The album takes one delete at a time. A window that closes meanwhile waits, so its photo is not left hidden.
 * A photo picked again before then keeps its place, and nothing is sent. Photos being added do not hold a delete back.
 */
function removeWhenFree(photo: Photo) {
  function busy() {
    return (
      !["showingPhotos", "couldNotRemovePhoto", "loadingPhotos"].includes(gallery.state()) ||
      galleryActor.snapshot().context.pendingRemove !== null
    );
  }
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
}

interface ViewerButton {
  label: string;
  icon: TemplateResult<2>;
  isDisabled?: boolean;
  onClick: () => void;
}

function viewerButton(button: ViewerButton): TemplateResult {
  return html`<button
    class="ui-icon-btn"
    aria-label=${button.label}
    ?disabled=${button.isDisabled ?? false}
    @click=${button.onClick}
  >
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      ${button.icon}
    </svg>
  </button>`;
}

const shareIcon = svg`<path d="M12 15V3" /><path d="M8 7l4-4 4 4" />
  <path d="M7 11H5v10h14V11h-2" />`;

/** Sends the open photo or video to another app. */
function shareButton(photo: Photo, options: AlbumOptions) {
  const { folderId } = photo;
  if (!canShareOut(photo, options) || folderId === undefined) return nothing;
  return viewerButton({
    label: copy("share_photos.share"),
    icon: shareIcon,
    onClick: () => sharePhotos.now({ folderId, photos: [pickOf(photo)], aim: "share" }),
  });
}

interface ChosenAction {
  currentTarget: HTMLElement;
  detail: { item: { value: string } };
}

type MoreValue = "details" | "save" | "copy" | "cover" | "report" | "delete";

function moreLabel(value: MoreValue, deleting: boolean): string {
  if (value === "details") return copy("lightbox.details");
  if (value === "save")
    return isStoreApp()
      ? copy("share_photos.save_to_photos")
      : copy("share_photos.save_to_downloads");
  if (value === "copy") return copy("copy_photos.one_photo");
  if (value === "cover") return copy("lightbox.cover_photo");
  if (value === "report") return copy("lightbox.report");
  return deleting ? copy("lightbox.deleting") : copy("lightbox.delete_2");
}

/** The Admin's tick on the photo that the album's card shows. */
interface CoverTick {
  isTicked: boolean;
  /** The albums are loading for the first time, or another change is being saved. */
  isBusy: boolean;
  /** Marks the photo, or takes the mark off when it has it. */
  change(): void;
}

/** Undefined for everybody but the Admin of the photo's album. */
function coverTickFor(
  photo: Photo,
  albums: ReturnType<typeof foldersViewModel>,
): CoverTick | undefined {
  const album = albums.folders.find(({ id }) => id === photo.folderId);
  if (album?.role !== "creator" || isOnlyLookedAt(album)) return undefined;
  const key = coverKeyOf(photo);
  const isTicked = album.cover === key;
  return {
    isTicked,
    isBusy: !albums.canChange,
    change() {
      const target = { folderId: album.id, name: album.name };
      folders.setCover(isTicked ? target : { ...target, cover: key });
    },
  };
}

interface MoreMenuOptions {
  album: AlbumOptions;
  canDelete: boolean;
  isDeleting: boolean;
  coverTick: CoverTick | undefined;
}

/** Details, then what is used less (saving, copying your own, the Cover photo, reporting someone else's), then delete. */
function moreMenu(photo: Photo, options: MoreMenuOptions) {
  const { folderId } = photo;
  const { album, canDelete, coverTick } = options;
  const values: MoreValue[] = ["details"];
  if (folderId !== undefined) {
    // Nothing is copied from an Originals album to another album.
    if (canSaveOut(photo, album)) values.push("save");
    if (photo.mine === true && album.kind === undefined) values.push("copy");
    if (coverTick !== undefined) values.push("cover");
    if (photo.mine !== true) values.push("report");
  }
  if (canDelete) values.push("delete");
  function chosen(event: ChosenAction): void {
    const { value } = event.detail.item;
    if (value === "details") openDetails();
    if (value === "delete") {
      // The confirm returns focus to the menu's trigger when it closes, so it has to be there.
      const trigger = event.currentTarget.querySelector<HTMLElement>("[data-viewer-menu]");
      trigger?.focus();
      void deleteFromLightbox(photo);
    }
    if (value === "cover") coverTick?.change();
    if (folderId === undefined) return;
    if (value === "report") reportPhoto(photo);
    if (value === "copy") copyPhotos.start(photosToCopy([photo], { folderId }));
    if (value === "save") sharePhotos.now({ folderId, photos: [pickOf(photo)], aim: "save" });
  }
  return html`<wa-dropdown placement="top-end" @wa-select=${chosen}>
    <button
      class="ui-icon-btn"
      slot="trigger"
      data-viewer-menu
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
    ${steadyEntries(values, (value) => moreItem(value, options))}
  </wa-dropdown>`;
}

function moreItem(value: MoreValue, options: MoreMenuOptions) {
  const { isDeleting: deleting, coverTick } = options;
  if (value === "cover") {
    // The item ticks itself on a tap, also when the change is not saved.
    const isTicked = live(coverTick?.isTicked === true);
    return html`<wa-dropdown-item
      type="checkbox"
      value=${value}
      ?disabled=${coverTick?.isBusy}
      .checked=${isTicked}
      >${moreLabel(value, deleting)}</wa-dropdown-item
    >`;
  }
  const isDelete = value === "delete";
  return html`<wa-dropdown-item
    value=${value}
    variant=${isDelete ? "danger" : "default"}
    ?disabled=${isDelete && deleting}
    >${moreLabel(value, deleting)}</wa-dropdown-item
  >`;
}

interface AlbumsOptions {
  folders: readonly Pick<
    FolderSummary,
    "id" | "kind" | "notice" | "keptForPerson" | "isSharingOff"
  >[];
}

function sharingOptionsOf(photo: Photo, options: AlbumsOptions): AlbumOptions {
  const album = options.folders.find(({ id }) => id === photo.folderId);
  return albumOptionsOf(album);
}

/** Share, then the ⋮ menu with details, the rest, and delete. */
function viewerActions(photo: Photo) {
  const share = watch(foldersActor, (f) => shareButton(photo, sharingOptionsOf(photo, f.context)));
  const more = watch(foldersActor, (f) => {
    const album = sharingOptionsOf(photo, f.context);
    const canDelete = canRemove(photo, roleFor(photo, f.context.folders));
    const coverTick = coverTickFor(photo, foldersViewModel(f));
    return watch(galleryActor, (s) => {
      const isDeleting = galleryViewModel(s, null).state === "removingPhoto";
      return moreMenu(photo, { album, canDelete, isDeleting, coverTick });
    });
  });
  return html`<div class="flex shrink-0 items-center gap-1">${share} ${more}</div>`;
}

function lightboxBody(photo: Photo, options: LightboxBodyOptions) {
  const { people, sequence, isHidden, isKidMode, now } = options;
  const actions = isKidMode ? nothing : viewerActions(photo);
  const adderFill = memberColor(people.find((p) => p.key === photo.member.key)?.color);
  const adderEdge = adderFill === undefined ? "border border-muted bg-surface" : "";
  const info = viewerInfo(html`
    <div class="flex items-center justify-between gap-3" data-viewer-facts>
      <div class="min-w-0">
        <div class="flex items-center gap-1.5 text-xs text-fg">
          <span
            class="inline-block h-2.5 w-2.5 shrink-0 rounded-full ${adderEdge}"
            style=${adderFill === undefined ? nothing : `background:${adderFill};`}
          ></span>
          <span class="truncate">${photo.member.name}</span>
        </div>
        <p class="mt-0.5 truncate text-xs text-muted" title=${formatFullDate(photo.addedAt)}>
          ${t("lightbox.added", { when: formatRelative(photo.addedAt) })}
        </p>
        ${notHereYet(photo, now)}
      </div>
      ${actions}
    </div>
  `);
  const player = isVideoPhoto(photo)
    ? videoPlayer(photo, {
        open: videos.openVideoFor(photo),
        onEscape: pressEscape,
        isLinuxComputer: isLinuxComputer(navigator.userAgent),
        watchComputers: (draw) => watchAlbumOnComputers(photo.folderId ?? "", { draw }),
      })
    : undefined;
  const picture = viewerSlides(photo, { sequence, player, fullPhoto: openFullPhoto });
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
        previous: { label: copy("lightbox.previous_photo"), onClick: () => stepByButton(-1) },
        next: { label: copy("welcome.next"), onClick: () => stepByButton(1) },
        info,
        onPhotoTap: tapPhoto,
      })}
    </div>
  `;
}

/** The photo's tile, or when the photo is gone the one that shows next, else the one before it. */
function tileNear(key: string, among: readonly string[]): HTMLElement | undefined {
  // A photo that just went still fades out as an inert picture.
  const all = document.querySelectorAll<HTMLElement>("[data-photo-tile]:not([inert])");
  const tiles = new Map([...all].map((tile) => [tile.dataset.photoTile, tile]));
  const at = among.indexOf(key);
  const nearest = [key, ...among.slice(at + 1), ...among.slice(0, Math.max(at, 0)).reverse()];
  const found = nearest.find((near) => tiles.has(near));
  return found === undefined ? undefined : tiles.get(found);
}

/** A tile partly on screen takes focus where it is: scrolling it fully into view would move it. Without a photo left the grid takes it. */
function focusTile(key: string, among: readonly string[]): void {
  const tile = tileNear(key, among);
  if (!tile) {
    document.querySelector<HTMLElement>("[data-album-photos]")?.focus({ preventScroll: true });
    return;
  }
  const box = tile.getBoundingClientRect();
  tile.focus({ preventScroll: box.bottom > 0 && box.top < window.innerHeight });
}

// The viewer is a dialog: focus goes to Close on open and back to the photo's tile on close.
let shownKey: string | undefined;
/** The photos around the open one, in the grid's order, from when it was last among them. */
let shownAmong: readonly string[] = [];
lightboxActor.on("change", {
  fn: (s) => {
    const photo = s.context.photo;
    const key = shownKey;
    if (photo && key === undefined) {
      queueMicrotask(() => closeButton(document)?.focus());
    }
    if (!photo && key !== undefined) {
      const among = shownAmong;
      queueMicrotask(() => focusTile(key, among));
    }
    const nextKey = photo ? photoKey(photo) : undefined;
    const around = photo ? openSequence().map(photoKey) : [];
    if (nextKey !== undefined && around.includes(nextKey)) shownAmong = around;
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
      noDelete: whyNoDelete(photo, album),
    };
    return watchAlbumOnComputers(photo.folderId ?? "", {
      draw: (onComputers) =>
        detailsSheet(photo, { ...who, onComputers, hasComputer: hasOwnComputers() }, now),
    });
  });
}

export function lightboxView() {
  return watch(lightboxActor, (s) => {
    const photo = s.context.photo;
    if (!photo) return null;
    return watch(syncActor, (sync) =>
      watch(kidModeActor, (kid) =>
        watch(presenceClockActor, (pc) => {
          const people = peopleIn(sync.context.status, photo.folderId, pc.context);
          const body = lightboxBody(photo, {
            people,
            sequence: openSequence(),
            isHidden: s.path[0] === "showingPhotoAlone",
            isKidMode: isKidModeOn(kid),
            now: pc.context.now,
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
    );
  });
}

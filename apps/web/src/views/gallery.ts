import { html, nothing, type TemplateResult } from "lit-html";
import { Directive, directive } from "lit-html/directive.js";
import { arrivalFocus } from "./arrival-focus";
import { takenMonthLine } from "./taken-month";
import { repeat } from "lit-html/directives/repeat.js";
import { when } from "lit-html/directives/when.js";
import { watch } from "@mantaq/lit";
import { kidModeActor } from "../kid-mode/kid-mode";
import { isKidModeOn } from "../machines/kid-mode-machine";
import { isRefusingChanges } from "../kid-mode/refusing";
import { onOutput } from "@mantaq/sugar";
import { smallPictureUrl } from "../cover-photo/cover-photo";
import type {
  DownloadSpeed,
  FolderSummary,
  JoinRequest,
  Photo,
  SyncMember,
  SyncStatus,
} from "@justus/core";
import {
  gallery,
  galleryActor,
  galleryViewModel,
  shownPhotos,
  photoKey,
  type GalleryActor,
} from "../machines/gallery-machine";
import {
  ALBUM_TOOLS,
  albumToolsClass,
  sharePhotosBar,
  tapTile,
  tileMark,
  tilePressed,
} from "./share-photos-view";
import { photoTile as pictureTile } from "#design/components/photo-tile.ts";
import { syncActor } from "../machines/sync-machine";
import { folders, foldersActor, foldersViewModel } from "../machines/folders-machine";
import { friendsActor } from "../machines/friends-machine";
import { addAsksOf, requestRowOf, type RequestRow } from "../utils/people";
import { people, peopleActor, peopleBusy, type PeopleChange } from "../machines/people-machine";
import { presenceClockActor } from "../machines/presence-clock-machine";
import { presenceOf, type PresenceClock } from "../utils/presence";
import { requestsActor } from "../machines/requests-machine";
import { prefs, prefsActor } from "../machines/prefs-machine";
import { formatFullDate } from "../utils/time";
import { videoLength } from "../utils/video-words";
import { connectionGivenUp, unreachableMember } from "../utils/reach-hint";
import { currentPage, isPeoplePage, open } from "../machines/router-machine";
import { countItems, itemsText } from "../utils/items-text";
import { photoWait, type PhotoWait } from "../utils/photo-wait";
import { arrivalLine, type ArrivalLine, type SpeedLead } from "../utils/arrival-line";
import { downloadCard, type DownloadCard } from "../utils/download-card";
import { type LeftOutVideos, leftOutVideos } from "../utils/left-out-videos";
import { downloadProgressActor, shownProgress } from "../machines/download-progress-machine";
import { downloadSpeedActor, shownSpeed } from "../machines/download-speed-machine";
import { dotMembers, showsAdderDots, tileAdder, type TileAdder } from "../utils/adder-dot";
import { memberColor } from "../utils/palette";
import { newPhotosFrom } from "../utils/new-photos-from";
import { type CalendarLook, type Density, gridColsFor } from "../utils/gallery-density";
import { gridPinch } from "../photo-grid/grid-pinch";
import { stepGrid } from "../photo-grid/grid-resize";
import { calendarButton, calendarLooks } from "../photo-calendar/calendar-toggle";
import { photoCalendar } from "../photo-calendar/photo-calendar";
import { dayOf, type MonthRange } from "../photo-calendar/photo-days";
import "../photo-grid/grid-resize.css";
import {
  addTargets,
  albumCards,
  groupPhotos,
  photosInScope,
  photosStillHere,
  sortPhotos,
  type AlbumCard,
  type PhotoScope,
  type PhotoSort,
} from "../utils/photo-scope";
import { gridMotion } from "./grid-motion";
import { holdAnchor, photoAnchor } from "./photo-anchor";
import { errorBanner } from "./error-banner";
import { startAlbum } from "./start-album";
import { addProgress, isAddingVideos, withReading } from "./add-progress";
import { albumName } from "./album-name";
import { batchSummary, imageFiles, planAdd } from "../utils/add-photos";
import { toast } from "./toast";
import {
  addableAlbum,
  addableVideos,
  refuseOtherFiles,
  addDroppedFiles,
  addFiles,
  inNativeShell,
  pickerInput,
  startAdd,
  addLabel,
} from "./photo-picker";
import { ownerShown } from "../utils/invite-link";
import { stillToDropLine } from "./still-to-drop";
import {
  noHelperNotice,
  photosLeftOutNotice,
  whoJoinedNotice,
  whoJoinedNotices,
  whoLeftNotice,
} from "./notices";
import { adminName, knownAdminName, waitingForAdmin } from "./invite";
import { deletedNotices, pendingAsks } from "./albums";
import { archivedSection } from "./album-rows";
import { answersLine } from "./answers-line";
import { albumFromAlbumSheetView } from "./album-from-album-sheet";
import { ledByLostPhonePart, newAlbumInstead } from "./own-computers/led-by-lost-phone";
import { albumMenu } from "./album-menu";
import { downloadCardView } from "./download-card";
import { downloadFirstButton } from "./download-first";
import { downloadMark, downloadMarkSpoken } from "./download-mark";
import { ownComputersActor } from "../machines/own-computer/own-computers";
import { peopleLink } from "./album-people-link";
import { albumBackupLine } from "./own-computers/album-on-computers";
import { avatarBadge } from "./avatar";
import { allAlbumsLink } from "./back-links";
import { openLightbox } from "./lightbox";
import { refreshButton } from "./pull-to-refresh";
import { tabs } from "./tabs";
import { albumKindLine, holdsOriginals } from "./originals";
import "./joined-read";
import "./joined-toast";
import "./new-photos";
import { isNewPhoto, newCount, seenActor, type SeenContext } from "../machines/seen-machine";
import { sharedPhotos } from "../machines/shared-photos-machine";
import { hasLeft } from "../machines/share-photos/share-photos";
import { unlessSomebodys } from "./own-computers/unless-somebodys";
import { comingBackOr } from "./own-computers/phone-place";
import { batchEnded, photoAdd, photoAddActor } from "../machines/photo-add-machine";

import { copy, t } from "../copy/copy";
import { isOnlyLookedAt } from "../utils/only-looked-at";
/**
 * Adding photos happens inside an album. Check the album can take them (before any picker
 * opens, so a dead end never costs a pick), pick one or many, then hand the
 * batch to the gallery actor, which adds them one by one with progress in
 * the gallery batch.
 *
 * In the native shell (Android/iOS WebView) the file input is dead (those
 * hosts have no onShowFileChooser), so the host picks (`justus.media`) and
 * stages the files where the worklet can import them. In a browser the
 * chosen files are posted to the worklet's `POST /photos` route.
 */

/** "New album" from Photos: name it in a sheet, then open it, ready for photos. */
async function newAlbum() {
  const id = await startAlbum(copy("start_album.create_album"), { mayHoldOriginals: true });
  if (!id) return;
  open(`/albums/${id}`);
  // Only the phone's picker opens by itself; in a browser a file input needs a tap, so nothing opens.
  if (inNativeShell()) void startAdd(id).catch(() => undefined);
}

/** Drag-and-drop and paste (browser/desktop): same batch path as the picker,
 * and only into the album on screen. */
function addDropped(scope: PhotoScope, files: FileList | File[] | null | undefined) {
  if (isRefusingChanges()) return;
  const images = imageFiles(files);
  const videos = addableVideos(files);
  if (images.length + videos.length === 0) {
    refuseOtherFiles(files);
    return;
  }
  if (scope.kind !== "album") {
    toast(copy("gallery.open_an_album_to_add"), {
      action: { label: copy("gallery.albums"), run: () => open("/albums") },
    });
    return;
  }
  const folderId = addableAlbum(scope.id);
  if (!folderId) return;
  refuseOtherFiles(files);
  if (holdsOriginals(folderId)) void addDroppedFiles(folderId, { images, videos });
  else addFiles(folderId, { images, videos });
}

const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes("Files") ?? false;
let dragDepth = 0;
/** Shows or hides the page's drop overlay without a re-render. */
function setDropOverlay(e: DragEvent, hidden: boolean) {
  const overlay = (e.currentTarget as Element | null)?.querySelector("[data-drop-overlay]");
  if (!(overlay instanceof HTMLElement)) return;
  overlay.classList.toggle("hidden", hidden);
  overlay.classList.toggle("flex", !hidden);
}
function dropHandlers(scope: PhotoScope) {
  if (inNativeShell()) return { enter: null, over: null, leave: null, drop: null };
  return {
    enter: (e: DragEvent) => {
      if (!hasFiles(e)) return;
      dragDepth += 1;
      setDropOverlay(e, false);
    },
    over: (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    },
    leave: (e: DragEvent) => {
      if (!hasFiles(e)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) setDropOverlay(e, true);
    },
    drop: (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth = 0;
      setDropOverlay(e, true);
      addDropped(scope, e.dataTransfer?.files);
    },
  };
}

/** The Photos page in view, as an add scope (null elsewhere). */
function routeScope(): PhotoScope | null {
  const page = currentPage();
  if (!page) return null;
  if (page.route === "gallery" || page.route === "photoAlbums") return { kind: "all" };
  if (page.route === "mine") return { kind: "mine" };
  if (page.route === "photoAlbum") return { kind: "album", id: page.params.id };
  return null;
}

// Paste a copied image on a Photos page to add it.
if (typeof document !== "undefined" && !inNativeShell()) {
  document.addEventListener("paste", (e) => {
    const scope = routeScope();
    const target = e.target as HTMLElement | null;
    if (!scope || target?.closest("input, textarea, [contenteditable]")) return;
    const files = [...(e.clipboardData?.files ?? [])];
    if (files.length === 0) return;
    e.preventDefault();
    addDropped(scope, files);
  });
}

/** Long enough to read "· N already there"; the timer still ends it if nobody taps Dismiss. */
const DUPLICATES_TOAST_MS = 10_000;
/** A batch this small that ends on its own album page needs no toast (#661). */
const QUIET_BATCH_BELOW = 5;
/** Closes the line an album's last add ended with. */
const closeAddedToast = new Map<string, () => void>();

// When a batch ends, say what happened wherever she is (a batch with
// duplicates stays up longer); one with failures keeps its card in the add
// row (with Retry) until dismissed.
onOutput(photoAddActor, (e) => {
  if (!batchEnded.is(e)) return;
  const batch = e.payload.batch;
  if (batch.vias.includes("shared")) sharedPhotos.addEnded(batch.failed.length);
  const failed = batch.failed.length > 0;
  const scope = routeScope();
  const onAlbum = scope?.kind === "album" && scope.id === batch.folderId;
  const folderId = batch.folderId as string;
  const album = albumName(batch.folderId);
  // A stopped batch that added, duplicated or failed nothing has nothing to say.
  const nothingHappened = batch.stopped && batch.added === 0 && batch.duplicates === 0 && !failed;
  if (nothingHappened) {
    photoAdd.dismiss(folderId);
    return;
  }
  const { unopened } = batch;
  if (unopened !== undefined) {
    toast(copy("originals.added_unopened", { n: unopened }), { duration: DUPLICATES_TOAST_MS });
  }
  if (failed && onAlbum) return;
  const action = onAlbum
    ? { label: copy("gallery.dismiss"), run: () => {} }
    : {
        label: copy("add_photos.open_album", { album }),
        run: () => open(`/albums/${folderId}`),
      };
  // The photos keep their row while videos of the same pick still go in, so the row says it.
  const staysInRow = !failed && isAddingVideos(folderId);
  if (staysInRow && onAlbum) return;
  // A stopped batch always says how many went in.
  const quiet =
    !batch.stopped && onAlbum && batch.duplicates === 0 && batch.total < QUIET_BATCH_BELOW;
  if (!quiet) {
    const summary = batchSummary(batch, album);
    // One pick after another: the newest line is enough.
    closeAddedToast.get(folderId)?.();
    closeAddedToast.set(
      folderId,
      toast(batch.stopped ? copy("add_photos.stopped", { summary }) : summary, {
        action,
        ...(batch.duplicates > 0 ? { duration: DUPLICATES_TOAST_MS } : {}),
      }),
    );
  }
  if (!failed && !staysInRow) photoAdd.dismiss(folderId);
});

/** What the Photos page knows of the album list. */
function albumListOf(f: Parameters<typeof foldersViewModel>[0]) {
  const { state, canChange, folders, error } = foldersViewModel(f);
  return {
    folders,
    /** The album list has not arrived yet; a failed or busy list is not loading. */
    foldersLoading: state === "albumsNotLoaded" || state === "loadingAlbums",
    foldersCanChange: canChange,
    /** Why no album is known; null unless the list failed with none to show. */
    foldersError: folders.length === 0 && state === "couldNotLoadAlbums" ? error : null,
  };
}

/** What an album page says when the album is not in the list. */
export function missingAlbumText(page: { folders: unknown[]; foldersLoading: boolean }) {
  return page.folders.length === 0 || page.foldersLoading
    ? copy("gallery.loading")
    : copy("gallery.this_album_isn_t_on");
}

/** Everything the Photos page reads, as one plain value. */
function photosPageOf(
  g: Parameters<typeof galleryViewModel>[0],
  albums: ReturnType<typeof albumListOf>,
  status: SyncStatus | null,
  requests: JoinRequest[],
  prefs: {
    density: Density;
    sort: PhotoSort;
    calendar?: CalendarLook;
    pickedMonths?: MonthRange;
    isKidMode?: boolean;
  },
) {
  const list = galleryViewModel(g, status);
  return {
    ...list,
    ...albums,
    photos: photosStillHere(list.photos, albums.folders),
    status,
    requests,
    ...prefs,
  };
}
type PhotosPage = ReturnType<typeof photosPageOf>;

/** Reads the four machines the Photos page shows, one `watch` inside the next. */
function pageView(body: (page: PhotosPage) => unknown) {
  return watch(galleryActor, (g) =>
    watch(foldersActor, (f) =>
      watch(syncActor, (ss) =>
        watch(requestsActor, (q) =>
          watch(prefsActor, (p) =>
            watch(kidModeActor, (kid) =>
              body(
                photosPageOf(g, albumListOf(f), ss.context.status, q.context.requests, {
                  density: p.context.density,
                  sort: p.context.sort,
                  calendar: p.context.calendar,
                  pickedMonths: p.context.pickedMonths,
                  isKidMode: isKidModeOn(kid),
                }),
              ),
            ),
          ),
        ),
      ),
    ),
  );
}

/** Empty-state illustration, smaller on phones so the words under it fit the first screen. */
function emptyIllustration() {
  return html`<svg
    viewBox="0 0 120 120"
    fill="none"
    aria-hidden="true"
    class="mx-auto mb-4 h-24 w-24 sm:h-30 sm:w-30"
  >
    <rect
      class="fill-surface stroke-line"
      x="26"
      y="18"
      width="68"
      height="84"
      rx="10"
    />
    <rect
      class="fill-subtle"
      x="34"
      y="26"
      width="52"
      height="44"
      rx="6"
    />
    <circle
      class="fill-warn"
      cx="52"
      cy="40"
      r="7"
    />
    <path d="M34 64 L48 50 L60 62 L68 54 L86 70 L86 70 L34 70 Z" class="fill-accent" />
    <rect
      class="fill-line"
      x="42"
      y="78"
      width="36"
      height="5"
      rx="2.5"
    />
  </svg>`;
}

function adderDot(adder: TileAdder) {
  const fill = memberColor(adder.color);
  return html`<span
    data-adder-dot=${fill === undefined ? "hollow" : "filled"}
    aria-hidden="true"
    class="${
      fill === undefined ? "ui-presence-dot-none" : "ui-presence-dot"
    } pointer-events-none absolute bottom-1.5 left-1.5"
    style=${fill === undefined ? nothing : `background:${fill};`}
  ></span>`;
}

interface TileNameOptions {
  adder: TileAdder | undefined;
}

/** What a screen reader says for a tile; a video also names its length and date. */
function tileName(photo: Photo, options: TileNameOptions): string {
  const { name, video } = photo;
  const { adder } = options;
  if (video === undefined) {
    return adder === undefined
      ? copy("gallery.view", { name })
      : copy("gallery.view_added_by", { name, adder: adder.name });
  }
  const length = videoLength(video.durationMs);
  const date = formatFullDate(photo.addedAt);
  return adder === undefined
    ? copy("gallery.view_my_video", { name, length, date })
    : copy("gallery.view_video", { name, length, date, adder: adder.name });
}

/** The tile's picture. A video shows its poster only: its own address is the whole video. */
function tilePicture(photo: Photo): TemplateResult {
  if (photo.video !== undefined) {
    return pictureTile({
      src: photo.thumbUrl ?? "",
      alt: "",
      length: videoLength(photo.video.durationMs),
      class: "transition duration-200 group-hover:brightness-90",
    });
  }
  const src = smallPictureUrl(photo);
  if (photo.thumbUrl === undefined && !(photo.mine && src)) {
    // The name stays where no picture comes: one that is not sent draws nothing over it.
    return html`<div
      class="relative flex aspect-square w-full items-center justify-center bg-subtle p-2 text-center text-xs text-muted"
      data-no-picture
    >
      <span class="line-clamp-3 [overflow-wrap:anywhere]">${photo.name}</span>
      ${when(
        src,
        (known) => html`<img
          class="absolute inset-0 h-full w-full object-cover"
          src=${known}
          alt=""
          referrerpolicy="no-referrer"
          loading="lazy"
        />`,
      )}
    </div>`;
  }
  return html`<img
    class="aspect-square w-full object-cover transition duration-200 group-hover:brightness-90"
    src="${src}"
    alt="${photo.name}"
    referrerpolicy="no-referrer"
    loading="lazy"
  />`;
}

/** One grid tile. `within` is the grid it sits in (the lightbox steps through
 * it). With `adder` it shows who added the photo. Only an album page's tiles
 * (`scope` "album") count looks. */
export function photoTile(
  photo: Photo,
  within: Photo[],
  adder?: TileAdder,
  scope?: PhotoScope["kind"],
) {
  return html`<div class="group relative">
    <figure
      data-motion-key=${photoKey(photo)}
      data-photo-tile=${photoKey(photo)}
      data-day=${dayOf(photo)}
      class="group relative m-0 cursor-pointer overflow-hidden bg-black focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 focus-visible:ring-inset"
      role="button"
      tabindex="0"
      aria-label=${tileName(photo, { adder })}
      aria-description=${downloadMarkSpoken(photo)}
      aria-pressed=${scope === "album" ? tilePressed(photo) : nothing}
      @click=${() => tapTile(photo, { open: () => openLightbox(photo, within) })}
      @keydown=${(e: KeyboardEvent) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          tapTile(photo, { open: () => openLightbox(photo, within) });
        }
      }}
    >
      ${tilePicture(photo)}
      ${adder === undefined ? nothing : adderDot(adder)}
      ${downloadMark(photo)}
      ${watch(seenActor, (s) =>
        isNewPhoto(s.context, photo)
          ? html`<span class="ui-new pointer-events-none absolute left-1.5 top-1.5"
              >${t("gallery.new_photo")}</span
            >`
          : nothing,
      )}
      ${scope === "album" ? tileMark(photo) : nothing}
    </figure>
    ${downloadFirstButton(photo)}
  </div>`;
}

/** Switch between the real timeline (date taken) and the Justus one (date
 * added). A radio group: it changes how the grid below is ordered. */
function sortControl(sort: PhotoSort) {
  function option(value: PhotoSort, label: string) {
    const on = sort === value;
    return html`<button
      class="ui-focus min-h-11 rounded-md px-2 text-xs font-medium transition ${
        on ? "bg-surface text-fg shadow-sm ring-1 ring-line" : "text-muted hover:text-fg"
      }"
      role="radio"
      aria-checked=${on ? "true" : "false"}
      @click=${() => prefs.setSort(value)}
    >
      ${label}
    </button>`;
  }
  return html`<div class="relative ml-auto flex w-fit items-center" data-photo-sort>
    <span id="photo-sort-label" class="sr-only">${t("gallery.sort_by")}</span>
    <div
      class="inline-flex gap-0.5 rounded-lg bg-subtle p-0.5"
      role="radiogroup"
      aria-labelledby="photo-sort-label"
    >
      ${option("added", copy("gallery.date_added"))} ${option("taken", copy("gallery.date_taken"))}
    </div>
  </div>`;
}

/** The first heading on the sort's line: as tall as the sort, and as wide as its words, so it drops below where they do not fit. */
const BESIDE_SORT = "min-h-12 w-max max-w-full items-center";

interface PhotoTimelineOptions {
  sort: PhotoSort;
  density: Density;
  members?: readonly SyncMember[];
  scope: PhotoScope["kind"];
}

/** An album's sort is in its menu, so nothing shares the first heading's line. "Recently added" on top
 * says what anyone sees, so only a screen reader still gets it there. Elsewhere the sort floats at its right. */
function firstHeadingClass(scope: PhotoScope["kind"], label: string): string {
  if (scope !== "album") return `${HEADING} ${BESIDE_SORT}`;
  return label === "Recently added" ? "sr-only" : LATER_HEADING;
}

const HEADING = "mb-2 flex gap-2 text-sm font-semibold text-fg outline-none";
const LATER_HEADING = `${HEADING} items-baseline`;

/** The timeline, newest first: by date added ("Recently added", then months)
 * or by date taken (months). */
function photoTimeline(photos: Photo[], options: PhotoTimelineOptions) {
  const { sort, density, members, scope } = options;
  const ordered = sortPhotos(photos, sort);
  return repeat(
    groupPhotos(ordered, sort),
    (group) => group.label,
    (group, index) => html`
      <div class="mt-6 first:mt-0">
        <h2
          class=${index === 0 ? firstHeadingClass(scope, group.label) : LATER_HEADING}
          data-motion-key=${"group:" + group.label}
          data-photo-group=${group.label}
          tabindex="-1"
        >
          <span>${group.label}</span>
          <span class="text-xs font-normal text-muted">${group.photos.length}</span>
        </h2>
        ${sort === "added" ? takenMonthLine(group) : nothing}
        <div class="clear-right grid ${gridColsFor(density)} gap-0.5 overflow-hidden rounded-xl">
          ${repeat(group.photos, photoKey, (p) =>
            photoTile(p, ordered, members === undefined ? undefined : tileAdder(p, members), scope),
          )}
        </div>
      </div>
    `,
  );
}

interface PhotoSettleView {
  sort: PhotoSort;
  density: Density;
  calendar?: CalendarLook;
}

/** What the grid and the photo anchor treat as a new page: a switch holds nothing. */
function photoSettle(scope: PhotoScope, options: PhotoSettleView): string {
  const scopeKey = scope.kind === "album" ? `album:${scope.id}` : scope.kind;
  const look = options.calendar ?? options.density;
  return `${scopeKey}|${options.sort}|${look}`;
}

interface ScopePhotosView {
  scope: PhotoScope;
  sort: PhotoSort;
  density: Density;
  /** The photos as a calendar instead, by date taken. */
  calendar?: CalendarLook;
  pickedMonths?: MonthRange;
  empty: () => unknown;
  /** The albums the photos are in. */
  folders?: readonly FolderSummary[];
  members?: readonly SyncMember[];
  isKidMode?: boolean;
}

/** A scope's photos, read straight from the actor so tiles and their
 * month headings keep their elements (and loaded images) and move together
 * when photos arrive or leave. */
export function scopePhotos(actor: GalleryActor, view: ScopePhotosView) {
  return watch(actor, (s) => {
    const here = photosStillHere(shownPhotos(s.context), view.folders ?? []);
    const photos = photosInScope(here, view.scope);
    const keys = sortPhotos(photos, view.sort).map(photoKey);
    const settle = photoSettle(view.scope, view);
    const shown = photos.length === 0 ? view.empty() : sortedPhotos(photos, view);
    return html`<div
      class="space-y-5 outline-none"
      tabindex="-1"
      data-album-photos
      ${gridMotion({ keys, settle, hold: holdAnchor })}
      ${gridPinch(stepGrid)}
    >
      ${shown}
    </div>`;
  });
}

function sortedPhotos(photos: Photo[], view: ScopePhotosView) {
  const members = view.members !== undefined && showsAdderDots(photos) ? view.members : undefined;
  const { sort, density, calendar, pickedMonths } = view;
  const scope = view.scope.kind;
  const hasControls = scope !== "album" && !view.isKidMode;
  if (calendar !== undefined) {
    // An album's name says nothing on its own page.
    const folders = scope === "album" ? [] : (view.folders ?? []);
    const albumNames = new Map(folders.map((folder) => [folder.id, folder.name]));
    return html`<div class="mb-2 flex items-center justify-end gap-1">
        ${calendarLooks(calendar)} ${hasControls ? calendarButton(true) : nothing}
      </div>
      ${photoCalendar(photos, { look: calendar, albumNames, pickedMonths })}`;
  }
  const timeline = photoTimeline(photos, { sort, density, members, scope });
  if (!hasControls) return timeline;
  // Floats, so it shares the first heading's line and takes its own only where the two do not fit.
  return html`<div class="flow-root">
    <div class="float-right flex items-center gap-1">
      ${sortControl(sort)} ${calendarButton(false)}
    </div>
    <div>${timeline}</div>
  </div>`;
}

interface PresenceLineOptions {
  /** Whose phone this one is still trying to reach. */
  connectingTo: string | undefined;
  clock: PresenceClock;
}

/** Who this phone reaches now, or that nobody else is in yet, for a screen reader; the faces on People show it. */
export function presenceLine(status: SyncStatus, options: PresenceLineOptions) {
  const { connectingTo, clock } = options;
  if (status.members.length <= 1) {
    return html`<p class="sr-only">${t("gallery.only_you_so_far_invite")}</p>`;
  }
  // Members first, self at index 0 (always "connected" to itself).
  const others = status.members.slice(1);
  const connected = others.filter((member) => presenceOf(member, clock) === "connected").length;
  return html`<p class="sr-only">${presenceText(connected, { connectingTo })}</p>`;
}

function presenceText(connected: number, options: Pick<PresenceLineOptions, "connectingTo">) {
  const { connectingTo } = options;
  if (connected > 0) return copy("gallery.connected_now", { connected });
  if (connectingTo === undefined) return copy("gallery.nobody_connected_right_now");
  return connectingTo === ""
    ? copy("gallery.connecting")
    : copy("gallery.connecting_to", { name: connectingTo });
}

interface EmptyStateOptions {
  body: string | typeof nothing;
  actions: unknown;
}

export function emptyState(title: string, options: EmptyStateOptions) {
  const { body, actions } = options;
  const line =
    body === nothing ? nothing : html`<p class="mx-auto mt-2 max-w-sm text-sm text-fg">${body}</p>`;
  return html`
    <div class="ui-card mt-4 px-6 py-6 text-center sm:py-10">
      ${emptyIllustration()}
      <h2 class="text-xl font-semibold text-fg">${title}</h2>
      ${line}
      <div class="mt-5 flex flex-wrap justify-center gap-2">${actions}</div>
    </div>
  `;
}

/** The only way in, for photos and videos alike. */
function addButton(page: PhotosPage, press: () => void) {
  return withReading(
    (reading) => html`<wa-button
      variant="brand"
      class="min-w-0 max-w-full"
      ?disabled=${!page.canAdd || reading.length > 0}
      data-add-photos
      @click=${press}
    >
      ${addLabel()}
    </wa-button>`,
  );
}

/** The Admin's name for the middle of a sentence, "the Admin" when this device doesn't know it. */
function midSentenceAdmin(page: { status: SyncStatus | null }, album: { id: string }): string {
  return page.status?.folder.id === album.id ? adminName(page.status) : copy("notices.the_admin");
}

/** What a Viewer reads in place of the add row. */
export function viewerLine(): string {
  return copy("gallery.you_re_a_viewer_you");
}

/** Under the Viewer's line: the ask to add photos, its answer and the button. The answer sits in a
 * live region that is on the page before the answer arrives, so a screen reader announces it. */
function askToAdd(page: PhotosPage, album: FolderSummary) {
  // The backend refuses an ask on an album with a notice, and nobody answers one when the Admin's phone was replaced.
  if (album.notice !== undefined || album.ledByLostPhone) return null;
  const who = midSentenceAdmin(page, album);
  const busy = !page.foldersCanChange;
  const putAway = album.askPutAway === true;
  const asked = album.askedToAdd !== undefined;
  // One template for every state: the status region is never swapped out, so its text is announced.
  const line = putAway
    ? html`<p class="text-sm text-muted [overflow-wrap:anywhere]" data-ask-put-away>
        ${t("gallery.ask_put_away")}
      </p>`
    : asked
      ? html`<p class="text-sm text-muted [overflow-wrap:anywhere]" data-asked-to-add>
          ${t("gallery.asked_admin", { who })}
        </p>`
      : nothing;
  function askAdmin() {
    folders.askToAddPhotos(album.id, album.name);
  }
  const button = putAway
    ? html`<button
        class="ui-btn-ghost mt-2 max-w-full [overflow-wrap:anywhere]"
        data-ask-again
        ?disabled=${busy}
        @click=${askAdmin}
      >
        ${t("gallery.ask_admin_again", { who })}
      </button>`
    : asked
      ? nothing
      : html`<button
          class="ui-btn-ghost mt-2 max-w-full [overflow-wrap:anywhere]"
          data-ask-to-add
          ?disabled=${busy}
          @click=${askAdmin}
        >
          ${t("gallery.ask_admin_to_let_add", { who })}
        </button>`;
  return html`<div class="mt-2" role="status" data-ask-line>${line}</div>${button}`;
}

/** The add button, on the line of the way back. Nothing where this device can't add. */
export function albumAddButtons(page: PhotosPage, album: FolderSummary) {
  if (isOnlyLookedAt(album)) return nothing;
  if (planAdd(album.id, page.folders, page.status).kind !== "direct") return nothing;
  return html`${pickerInput(album.id)}
  ${addButton(page, () => void startAdd(album.id))}`;
}

/** What is being added to the album, or when this device can't add here, why not. */
export function albumAddRow(page: PhotosPage, album: FolderSummary) {
  // The status region is the same element in every state, so the removed line is announced as it arrives.
  const ended = endedLine(album);
  const body = ended ? newAlbumFromOld(page, album) : albumAddBody(page, album);
  // Visually hidden while empty, so it takes no room in the spaced column.
  return html`<div class=${ended ? "text-sm text-muted" : "sr-only"} role="status">
      ${ended ?? nothing}
    </div>${body}`;
}

function newAlbumOptions(page: PhotosPage, album: FolderSummary) {
  const status = page.status?.folder.id === album.id ? page.status : undefined;
  return { status, isKidMode: page.isKidMode === true, newAlbum: () => void newAlbum() };
}

function newAlbumFromOld(page: PhotosPage, album: FolderSummary) {
  return album.notice?.kind === "oldVersion"
    ? newAlbumInstead(newAlbumOptions(page, album))
    : nothing;
}

/** Why nothing is added to an album that is only looked at; undefined for one that goes on. */
function endedLine(album: FolderSummary) {
  if (album.notice?.kind === "removed") return t("gallery.you_re_no_longer_in");
  return album.notice?.kind === "oldVersion" ? t("notices.old_version") : undefined;
}

/** On somebody's own computer nothing is added. It says so when the album is about to go. */
function keptUntilLine(kept: NonNullable<FolderSummary["keptForPerson"]>) {
  if (kept.endsAt === undefined) return nothing;
  const date = new Date(kept.endsAt).toLocaleDateString(undefined, { dateStyle: "long" });
  return html`<p class="text-sm text-muted">${t("own_computers.album_goes", { date })}</p>`;
}

/** The add row for an album that is still joined: kept out of albumAddRow so its status region stays put. */
function albumAddBody(page: PhotosPage, album: FolderSummary) {
  if (album.keptForPerson) return keptUntilLine(album.keptForPerson);
  if (album.ledByLostPhone === "yours") {
    return ledByLostPhonePart(newAlbumOptions(page, album));
  }
  const plan = planAdd(album.id, page.folders, page.status);
  if (plan.kind === "unknown") {
    return html`<p class="text-sm text-muted">${t("gallery.getting_your_access")}</p>`;
  }
  if (plan.kind === "viewer") {
    // A video still going in when the right to add was lost says here how it ended.
    const ask = askToAdd(page, album) ?? html`<p class="text-sm text-muted">${viewerLine()}</p>`;
    return html`${ask} ${addProgress({ albums: [album] })}`;
  }
  if (plan.kind === "pending") {
    return html`<p class="text-sm text-muted">
      ${t("gallery.you_can_add_photos_once", {
        owner: ownerShown(
          page.status?.folder.id === album.id ? knownAdminName(page.status) : "",
          "mid",
        ),
      })}
    </p>`;
  }
  return addProgress({ albums: [album] });
}

/** Shown over the page while photos are dragged onto it. */
export function dropOverlay(page: PhotosPage, scope: PhotoScope) {
  const plan = scope.kind === "album" ? planAdd(scope.id, page.folders, page.status) : null;
  const [title, detail] = !plan
    ? [copy("gallery.open_an_album_to_add_2")]
    : plan.kind === "direct"
      ? [copy("gallery.drop_to_add_to", { albumName: albumName(plan.folderId) })]
      : plan.kind === "unknown"
        ? [copy("gallery.getting_your_access")]
        : [
            copy("gallery.you_can_t_add_to", { name: plan.album.name }),
            plan.kind === "newer"
              ? copy("originals.newer_line")
              : plan.kind === "unread"
                ? copy("originals.unread_line")
                : copy("gallery.ask_the_admin_or_start"),
          ];
  return html`<div
    data-drop-overlay
    class="hidden pointer-events-none fixed inset-0 z-30 items-center justify-center bg-accent/10 p-6"
  >
    <div
      class="rounded-3xl border-2 border-dashed border-accent bg-surface px-8 py-6 text-center text-fg shadow-xl"
    >
      <p class="text-lg font-semibold">${title}</p>
      ${detail ? html`<p class="mt-1 text-sm text-muted">${detail}</p>` : null}
    </div>
  </div>`;
}

/** Empty All or Added by me: point into an album too. */
function openAlbumAction(folders: FolderSummary[]) {
  const targets = addTargets(folders);
  return targets.length === 1
    ? html`<a class="ui-btn-primary inline-flex items-center" href="/albums/${targets[0].id}"
        >${t("gallery.open", { name: targets[0].name })}</a
      >`
    : html`<a class="ui-btn-primary inline-flex items-center" href="/albums"
        >${t("gallery.choose_an_album")}</a
      >`;
}

/** A new phone whose albums are on their way from the person's computer. */
function albumsComing(): TemplateResult {
  return emptyState(copy("new_phone.coming_back"), {
    body: copy("own_computers.keep_both_open"),
    actions: nothing,
  });
}

function startAlbumState(): TemplateResult {
  return emptyState(copy("gallery.no_photos_yet"), {
    body: nothing,
    actions: unlessSomebodys(
      () => html`<wa-button variant="brand" @click=${() => void newAlbum()}
          >${t("gallery.start_an_album")}</wa-button
        >
        <a class="ui-btn-ghost inline-flex items-center" href="/join"
          >${t("albums.join_with_an_invite_link")}</a
        >`,
    ),
  });
}

/** What stands where the photos would; nothing under a load error, which does not know there are none. */
export function scopeEmptyState(page: PhotosPage, scope: PhotoScope, album: FolderSummary | null) {
  if (album?.notice?.kind === "removed") {
    return emptyState(copy("gallery.removed_empty_title"), {
      body: copy("gallery.removed_empty_body"),
      actions: nothing,
    });
  }
  if (album?.notice?.kind === "oldVersion") {
    return emptyState(copy("gallery.removed_empty_title"), { body: nothing, actions: nothing });
  }
  if (page.error) return null;
  if (album) {
    const canAdd = !page.isKidMode && planAdd(album.id, [album], null).kind === "direct";
    return emptyState(copy("gallery.no_photos_in_this_album"), {
      body: canAdd
        ? copy("gallery.add_the_first_one_with")
        : copy("gallery.photos_show_up_here_when"),
      actions: nothing,
    });
  }
  if (page.folders.length === 0) {
    if (page.foldersLoading) return loadingPhotos(page, { scope: scope.kind });
    if (page.foldersError !== null) return null;
    if (page.isKidMode) {
      return emptyState(copy("gallery.no_photos_yet"), { body: nothing, actions: nothing });
    }
    return html`${comingBackOr({ coming: albumsComing, otherwise: startAlbumState })}`;
  }
  const canAdd = !page.isKidMode && addTargets(page.folders).length > 0;
  if (scope.kind === "mine" && !page.isKidMode) {
    return emptyState(copy("gallery.you_haven_t_added_any"), {
      body: copy("gallery.open_an_album_and_add"),
      actions: canAdd ? openAlbumAction(page.folders) : nothing,
    });
  }
  return emptyState(copy("gallery.no_photos_yet"), {
    body: canAdd
      ? copy("gallery.open_an_album_to_add_3")
      : copy("gallery.photos_show_up_here_when_2"),
    actions: canAdd ? openAlbumAction(page.folders) : nothing,
  });
}

type PhotoTab = PhotoScope["kind"];

function photoTabs(active: PhotoTab) {
  return tabs(
    copy("gallery.show_photos"),
    [
      { id: "album", label: copy("gallery.albums"), href: "/albums" },
      { id: "all", label: copy("gallery.all"), href: "/" },
      { id: "mine", label: copy("gallery.added_by_me"), href: "/mine" },
    ],
    active,
  );
}

interface PageHeaderOptions {
  /** The tabs, or in an album the way back. Without it the title shows. */
  line: TemplateResult | undefined;
  /** What an open album has at the end of the line; its own title follows below. */
  tools?: unknown;
  /** The open album, whose buttons are unseen while its photos are shared. */
  albumId?: string;
}

/** One line with Refresh. What leads it stands in for the title, which only a screen reader still gets. */
function pageHeader(page: PhotosPage, options: PageHeaderOptions) {
  const { line, tools, albumId } = options;
  const toolsClass = albumId === undefined ? ALBUM_TOOLS : albumToolsClass(albumId);
  const title = line ? "sr-only" : "text-2xl font-semibold tracking-tight text-fg";
  // The album's own title follows close under its way back.
  // With larger text the buttons go below the way back.
  const space = tools === undefined ? "" : "-mb-3 flex-wrap";
  // As tall as the tabs, so the page stays still when they take the title's place.
  const height = line ? "" : "min-h-13";
  return html`<div class="relative flex items-center justify-between gap-3 ${space} ${height}">
    <h1 class=${title}>${t("gallery.photos")}</h1>
    ${line}
    <div class=${toolsClass} data-page-tools>
      ${refreshButton({ disabled: page.fatal })} ${tools}
    </div>
  </div>`;
}

/** The tabs, once there are albums to look at. */
function tabsOnceUseful(page: PhotosPage, active: PhotoTab) {
  return page.folders.length > 0 ? photoTabs(active) : undefined;
}

/** What the album's join line says: the oldest asker by name unless it copies a friend's name, or the count when several wait. */
export function requestLineText(oldest: RequestRow, waiting: number): TemplateResult {
  if (waiting > 1) return t("ask_toast.people_want_to_join", { count: waiting });
  if (oldest.clash !== undefined) return t("gallery.someone_wants_to_join");
  return t("gallery.name_wants_to_join", { name: oldest.name });
}

interface RequestLineOptions {
  text: TemplateResult;
  /** The face of the one who waits; nothing when several do. */
  badge: TemplateResult | typeof nothing;
}

/** Who is waiting to join this album: a row that opens People, where they are answered. */
function requestLine(albumId: string, options: RequestLineOptions) {
  return html`<div data-request-line>
    <a
      class="ui-card ui-focus flex min-h-13 items-center gap-3 px-4 py-3 text-sm font-medium text-fg"
      href="/sharing/${encodeURIComponent(albumId)}"
    >
      ${options.badge}
      <span class="min-w-0 flex-1 [overflow-wrap:anywhere]">${options.text}</span>
      <span class="text-muted" aria-hidden="true">›</span>
    </a>
  </div>`;
}

/** One muted line under who is connected: previews on their way to this phone, and photos a member's phone lacks. */
export function photoWaitLine(w: PhotoWait) {
  const { coming, waitsFor } = w;
  if (coming === undefined && waitsFor === undefined) return null;
  const waits =
    waitsFor === undefined
      ? null
      : waitsFor.phones.length === 1
        ? t("gallery.photos_wait_for_one", {
            count: waitsFor.count,
            name: waitsFor.phones[0]!.name,
          })
        : t("gallery.photos_wait_for_many", {
            count: waitsFor.count,
            phones: waitsFor.phones.length,
          });
  return html`<p class="text-sm text-muted" data-photo-wait>
    ${coming === undefined ? null : t("gallery.photos_coming", { count: coming })}${
      coming !== undefined && waits !== null ? html`<span aria-hidden="true"> · </span>` : null
    }${waits}
  </p>`;
}

onOutput(peopleActor, (e) => {
  if (e.type !== "PEOPLE_CHANGED") return;
  const change = e.payload as PeopleChange;
  if (change.kind === "putAskAway") {
    toast(copy("gallery.ask_put_away_toast", { name: change.name }));
  }
});

/** The People page shows a failed let itself; anywhere else a toast says it, once. */
onOutput(peopleActor, (e) => {
  if (e.type !== "PEOPLE_NOT_CHANGED") return;
  const change = e.payload as PeopleChange;
  if (change.kind === "putAskAway") {
    toast(copy("gallery.ask_put_away_failed", { name: change.name }));
  }
  if (change.kind !== "letAdd" || isPeoplePage(change.folderId)) return;
  const action = copy("albums.verb_let_add_photos", { name: change.name ?? "" });
  toast(copy("albums.couldn_t_try_again", { action, name: albumName(change.folderId) }));
  people.forgetFailure(change.folderId);
});

/** One card per Viewer asking to add photos, each with the tap that lets them. */
function addAsksBlock(status: SyncStatus) {
  return watch(friendsActor, (f) => {
    const asks = addAsksOf(status, f.context.friends);
    if (asks.length === 0) return null;
    return watch(
      peopleActor,
      (p) =>
        html`<ul class="space-y-2" data-add-asks>
          ${asks.map(
            ({ key, name, askedAt }) =>
              html`<li class="ui-card p-3 [overflow-wrap:anywhere]" data-add-ask=${key}>
                <p class="text-sm text-fg">${t("gallery.name_asks_to_add", { name })}</p>
                <div class="mt-2 flex flex-wrap gap-2">
                  <button
                    class="ui-btn-ghost"
                    data-let-add=${key}
                    ?disabled=${peopleBusy(p)}
                    @click=${() => people.letViewerAddPhotos(status.folder.id, key, name)}
                  >
                    ${t("album.let_add_photos", { name })}
                  </button>
                  <button
                    class="ui-btn-ghost"
                    data-ask-not-now=${key}
                    ?disabled=${peopleBusy(p)}
                    @click=${() => people.putAskAway(status.folder.id, { memberKey: key, askedAt, name })}
                  >
                    ${t("invite.not_now")}
                  </button>
                </div>
              </li>`,
          )}
        </ul>`,
    );
  });
}

interface OldestRequestOptions {
  oldest: JoinRequest;
  waiting: number;
}

function oldestRequestLine(albumId: string, options: OldestRequestOptions) {
  const { oldest, waiting } = options;
  const row = requestRowOf(oldest, friendsActor.snapshot().context.friends);
  const isNamed = waiting === 1 && row.clash === undefined;
  const badge = isNamed ? avatarBadge(row.name, "", "ui-avatar-sm") : nothing;
  return requestLine(albumId, { text: requestLineText(row, waiting), badge });
}

function answersFor(albums: readonly FolderSummary[]) {
  return watch(friendsActor, (saved) => answersLine(albums, { friends: saved.context.friends }));
}

/** The album's name, and all Kid mode shows above its photos. An extreme name stops at three lines, so photos stay in sight. */
function albumTitle(album: FolderSummary) {
  return html`<h2
    class="line-clamp-3 min-w-0 text-2xl font-semibold [overflow-wrap:anywhere] tracking-tight text-fg outline-none"
    tabindex="-1"
    ${arrivalFocus(album.id)}
  >
    ${album.name}
  </h2>`;
}

/** Whether the person's computer has the album. Nothing for an album that this phone is not in, or not yet. */
function backupLine(page: PhotosPage, album: FolderSummary) {
  if (album.pending || isOnlyLookedAt(album)) return nothing;
  return watch(ownComputersActor, ({ context: { summary } }) =>
    albumBackupLine(album, { summary, photos: page.photos }),
  );
}

export function albumHeader(page: PhotosPage, album: FolderSummary) {
  if (page.isKidMode) return albumTitle(album);
  const status = page.status?.folder.id === album.id ? page.status : undefined;
  const here = album.role === "creator" ? page.requests.filter((r) => r.folderId === album.id) : [];
  const waiting = here.length;
  const oldest = here.reduce<(typeof here)[number] | undefined>(
    (first, r) => (first === undefined || r.requestedAt < first.requestedAt ? r : first),
    undefined,
  );
  const isOwing = album.role === "creator" && (album.helper?.answersOnTheWay ?? 0) > 0;
  const slot = isOnlyLookedAt(album)
    ? null
    : oldest !== undefined
      ? oldestRequestLine(album.id, { oldest, waiting })
      : status && !isOwing
        ? html`${watch(presenceClockActor, ({ context: clock }) =>
            presenceLine(status, {
              connectingTo: connectionGivenUp(clock)
                ? undefined
                : (unreachableMember(status) ?? undefined),
              clock,
            }),
          )}`
        : null;
  return html`
    <div class="space-y-2" data-motion-key="section:album">
      <div class="flex flex-wrap items-center justify-between gap-x-3">
        ${albumTitle(album)}
        ${peopleLink(album, { status })}
      </div>
      ${backupLine(page, album)}
      ${album.pending || isOnlyLookedAt(album) ? nothing : albumKindLine(album)}
      ${noHelperNotice([album], !page.foldersCanChange)}
      ${photosLeftOutNotice(album, !page.foldersCanChange)}
      ${whoJoinedNotice(album, !page.foldersCanChange)} ${whoLeftNotice(album, !page.foldersCanChange)}
      ${album.notice === undefined && status ? addAsksBlock(status) : null}
      ${slot} ${answersFor([album])} ${album.notice === undefined && status ? stillToDropLine(status) : null}
      ${albumAddRow(page, album)}
      ${downloadCardPlace(page, { album, status })}
      ${watch(seenActor, (s) =>
        watch(downloadSpeedActor, (d) =>
          albumStatusBlock({ seen: s.context, page, album, status, speed: shownSpeed(d) }),
        ),
      )}
    </div>
  `;
}

interface DownloadCardPlaceOptions {
  album: FolderSummary;
  /** Unset while it is not known who is in the album. */
  status: SyncStatus | undefined;
}

/** What comes now, or why nothing does, while this phone downloads all of the album. Only this redraws as it comes. */
function downloadCardPlace(page: PhotosPage, options: DownloadCardPlaceOptions) {
  const { album, status } = options;
  if (album.notice !== undefined || status === undefined) return nothing;
  const photos = photosInScope(page.photos, { kind: "album", id: album.id });
  const others = status.members.slice(1);
  const isAlone = !others.some((member) => member.connected);
  return watch(downloadProgressActor, (coming) =>
    watch(downloadSpeedActor, (arriving) =>
      watch(presenceClockActor, ({ context: clock }) =>
        watch(friendsActor, ({ context: { friends } }) => {
          const card = downloadCard(photos, {
            albumId: album.id,
            keepAll: album.keepAll,
            progress: shownProgress(coming),
            speed: shownSpeed(arriving),
            isConnecting: isAlone && !connectionGivenUp(clock),
            isAlone,
            friends,
          });
          const leftOut = leftOutVideos(photos, {
            keepAll: album.keepAll,
            progress: shownProgress(coming),
          });
          return cardOfVisit({ album, card, leftOut });
        }),
      ),
    ),
  );
}

interface CardOfVisitOptions {
  album: FolderSummary;
  card: DownloadCard | undefined;
  leftOut: LeftOutVideos | undefined;
}

/**
 * How many are saved shows only to somebody who saw the download: the next visit of the album has no card for it.
 * What Download all leaves out shows on every visit.
 */
class CardOfVisit extends Directive {
  #albumId: string | undefined;
  #sawDownload = false;
  render(options: CardOfVisitOptions) {
    const { album, card, leftOut } = options;
    if (album.id !== this.#albumId) this.#sawDownload = false;
    this.#albumId = album.id;
    this.#sawDownload ||= card !== undefined && card.kind !== "saved";
    return downloadCardView(this.#sawDownload ? card : undefined, { album, leftOut });
  }
}
const cardOfVisit = directive(CardOfVisit);

/** One line for Ben: how many photos are new in this album and who added them, most first. */
interface NewPhotosInput {
  seen: SeenContext;
  photos: Photo[];
  albumId: string;
}

function newPhotosLine(input: NewPhotosInput) {
  const { seen, photos, albumId } = input;
  const fresh = photosInScope(photos, { kind: "album", id: albumId }).filter((p) =>
    isNewPhoto(seen, p),
  );
  const from = newPhotosFrom(fresh);
  if (from === null) return undefined;
  const newItems = itemsText(countItems(fresh));
  const [first, ...next] = from.named;
  return html`<p class="text-sm text-fg break-words" data-new-photos-line>
    ${
      first === undefined
        ? t("gallery.new_photos_count", { items: newItems })
        : from.more === undefined && next.length === 0
          ? t("gallery.new_photos_from_one", { items: newItems, name: first.name })
          : html`${t("gallery.new_from_first", { count: first.count, name: first.name })}${next.map(
              (n) => t("gallery.new_from_next", { count: n.count, name: n.name }),
            )}${from.more === undefined ? null : t("gallery.new_from_more", { count: from.more })}`
    }
  </p>`;
}

/** The album's status block: the new-photos line, then the photos-coming row. A row that has
 * shown keeps its place until the page closes, so the block never gets shorter while it is
 * watched; a quiet album has no block. */
interface StatusBlockView {
  albumId: string;
  line: unknown;
  wait: unknown;
}

class PhotoStatus extends Directive {
  #album: string | undefined;
  #lineShown = false;
  #waitShown = false;
  render(view: StatusBlockView) {
    if (view.albumId !== this.#album) {
      this.#album = view.albumId;
      this.#lineShown = false;
      this.#waitShown = false;
    }
    this.#lineShown ||= view.line != null;
    this.#waitShown ||= view.wait != null;
    if (!this.#lineShown && !this.#waitShown) return nothing;
    return html`<div class="space-y-2" data-photo-status>${statusRow({ content: view.line, shown: this.#lineShown })}${statusRow({ content: view.wait, shown: this.#waitShown })}</div>`;
  }
}
const photoStatus = directive(PhotoStatus);

interface AlbumStatusInput {
  seen: SeenContext;
  page: PhotosPage;
  album: FolderSummary;
  status: SyncStatus | undefined;
  speed: DownloadSpeed | undefined;
}

/** The album's status block for this visit: its new-photos line and the photos-coming row. */
function albumStatusBlock(input: AlbumStatusInput) {
  const { seen, page, album, status, speed } = input;
  const photos = photosInScope(page.photos, { kind: "album", id: album.id });
  const arrival =
    album.notice === undefined && status
      ? arrivalLine(photoWait(photos, status.members), {
          speed,
          albumId: album.id,
          hasCard: album.keepAll !== undefined,
        })
      : undefined;
  const newLine = newPhotosLine({ seen, photos: page.photos, albumId: album.id });
  const row = arrival === undefined ? undefined : arrivalRow(arrival);
  // While photos arrive, the speed row takes the new-photos line's place, so no gap shows above it.
  const speedTakesLine =
    arrival?.kind === "speed" && speed?.isDone === false && newLine !== undefined;
  return photoStatus({
    albumId: album.id,
    line: speedTakesLine ? row : newLine,
    wait: speedTakesLine ? undefined : row,
  });
}

function speedLeadText(lead: SpeedLead) {
  switch (lead.kind) {
    case "coming":
      return t("gallery.photos_coming", { count: lead.count });
    case "downloading":
      return t("gallery.downloading");
    case "downloaded":
      return t("gallery.downloaded");
  }
}

/** The status row under who is connected: today's photos-waiting line, or how fast photos arrive. The speed row is one line; a long name is what gets cut. */
export function arrivalRow(line: ArrivalLine) {
  if (line.kind === "wait") return photoWaitLine(line.wait);
  return html`<p class="text-sm text-muted truncate" data-photo-wait data-speed>
    ${speedLeadText(line.lead)}<span aria-hidden="true"> · </span><span class="font-medium text-fg tabular-nums">${t("gallery.speed", { megabytes: line.megabytes })}</span>
  </p>`;
}

/** A status row's content; once it has shown, an empty slot of the same height in its place. */
interface StatusRowInput {
  content: unknown;
  shown: boolean;
}

function statusRow(input: StatusRowInput) {
  if (input.content != null) return input.content;
  return input.shown
    ? html`<div class="h-5" aria-hidden="true" data-photo-status-gap></div>`
    : nothing;
}

const LOADING_TILE = "aspect-square animate-pulse bg-line motion-reduce:animate-none";

/** The height of the first heading, kept empty while the photos load. In an album "Recently added" takes none. */
function headingRoom(scope: PhotoScope["kind"], sort: PhotoSort) {
  if (scope !== "album") return html`<div class="mb-2 h-12"></div>`;
  return sort === "taken" ? html`<div class="mb-2 h-5"></div>` : nothing;
}

interface LoadingPhotosOptions {
  scope: PhotoScope["kind"];
}

/** Grey tiles where the photos will be, laid out as `photoTimeline` lays them out. */
function loadingPhotos(page: PhotosPage, options: LoadingPhotosOptions) {
  const tile = html`<div class=${LOADING_TILE}></div>`;
  return html`<div>
    ${headingRoom(options.scope, page.sort)}
    <div
      class="grid ${gridColsFor(page.density)} gap-0.5 overflow-hidden rounded-xl"
      data-loading-tiles
    >
      ${Array.from({ length: 18 }, () => tile)}
    </div>
  </div>`;
}

/** Grey tiles where the album cards will be, with the room `albumCard` keeps for the name and the count. */
function loadingAlbums() {
  const card = html`<div>
    <div class="${LOADING_TILE} rounded-2xl ring-1 ring-line"></div>
    <div class="mt-2 h-9"></div>
  </div>`;
  return html`<div class="${ALBUM_CARDS}" data-loading-tiles>
    ${Array.from({ length: 8 }, () => card)}
  </div>`;
}

/** Why the photos or the album list did not load, with Retry, or Reload when the photos actor is dead. */
function loadErrorBanner(page: PhotosPage) {
  const failed = page.state === "couldNotLoadPhotos" || page.foldersError !== null;
  function retryBoth() {
    if (page.state === "couldNotLoadPhotos") gallery.load();
    folders.retry();
  }
  return errorBanner(page.error ?? page.foldersError, {
    whatFailed:
      page.error === null
        ? copy("error.couldn_t_load_your_albums")
        : copy("error.couldn_t_load_your_photos"),
    onRetry: failed && !page.fatal ? retryBoth : undefined,
    onReload: page.fatal ? () => window.location.reload() : undefined,
  });
}

/** The photo on the album's card, so Back can bring it from its place here to there. */
function coverKey(album: FolderSummary, photos: Photo[]): string {
  const cover = albumCards([album], photos)[0]?.cover;
  return cover ? photoKey(cover.photo) : "";
}

interface PageNoticesOptions {
  scope: PhotoScope["kind"];
  /** Shown on Albums: albums that are gone. */
  goneAlbums?: TemplateResult | typeof nothing;
}

/** What waits for an answer or tells of people, above the photos. Kid mode shows none of it. */
function pageNotices(page: PhotosPage, options: PageNoticesOptions) {
  if (page.isKidMode) return nothing;
  const asks = options.scope === "album" ? nothing : pendingAsks();
  const joined =
    options.scope === "all"
      ? html`${noHelperNotice(page.folders, !page.foldersCanChange)}
        ${whoJoinedNotices(page.folders, !page.foldersCanChange)}`
      : nothing;
  return html`${waitingForAdmin()} ${asks} ${options.goneAlbums ?? nothing} ${joined}`;
}

function photosBody(page: PhotosPage, scope: PhotoScope) {
  const { state } = page;
  const album =
    scope.kind === "album" ? (page.folders.find((f) => f.id === scope.id) ?? null) : null;
  const loading =
    (state === "loadingPhotos" || state === "photosNotLoaded") && page.photos.length === 0;
  const drop = dropHandlers(scope);
  const photos = loading
    ? loadingPhotos(page, { scope: scope.kind })
    : scope.kind === "album" && !album
      ? null
      : scopePhotos(galleryActor, {
          scope,
          sort: page.sort,
          density: page.density,
          calendar: page.calendar,
          pickedMonths: page.pickedMonths,
          folders: page.folders,
          empty: () => scopeEmptyState(page, scope, album),
          members: dotMembers(scope, page.status),
          isKidMode: page.isKidMode,
        });
  const line = scope.kind === "album" ? allAlbumsLink() : tabsOnceUseful(page, scope.kind);
  const status = page.status ?? undefined;
  const isReading = album !== null && status?.folder.id === album.id;
  const menu = isReading
    ? albumMenu(status, { sort: page.sort, isCalendar: page.calendar !== undefined })
    : nothing;
  const tools =
    album === null || page.isKidMode ? undefined : html`${albumAddButtons(page, album)} ${menu}`;
  const header = pageHeader(page, { line, tools, albumId: album?.id });
  return html`
    <div
      class="space-y-5"
      ${photoAnchor(photoSettle(scope, page))}
      data-album-page=${album === null ? nothing : coverKey(album, page.photos)}
      @dragenter=${drop.enter}
      @dragover=${drop.over}
      @dragleave=${drop.leave}
      @drop=${drop.drop}
    >
      ${header}
      ${page.isKidMode ? nothing : dropOverlay(page, scope)}
      ${pageNotices(page, { scope: scope.kind })}
      ${
        scope.kind === "album"
          ? album
            ? albumHeader(page, album)
            : html`<p class="text-muted">${missingAlbumText(page)}</p>`
          : null
      }
      ${loadErrorBanner(page)}
      ${photos === null ? null : html`<div data-motion-key="section:photos">${photos}</div>`}
      ${scope.kind === "album" && !page.isKidMode ? sharePhotosBar() : null}
    </div>
    ${scope.kind === "album" && !page.isKidMode ? albumFromAlbumSheetView() : null}
  `;
}

/** The Photos page for one scope: every photo, only yours, or one album. */
export function galleryView(scope: PhotoScope) {
  return pageView((page) => photosBody(page, scope));
}

function peopleCount({ members, notice, keptForPerson }: FolderSummary) {
  if (notice?.kind === "removed") return html`· ${t("photo_holders.no_longer_in_this_album")}`;
  if (notice?.kind === "oldVersion") return html`· ${t("albums.old_version")}`;
  // On somebody's computer "Only you" would be the computer.
  if (keptForPerson && members === 1) return nothing;
  return members === 1 ? t("gallery.only_you") : t("gallery.member", { members });
}

interface AlbumCardFacts {
  waiting: number;
  fresh: number;
  /** The photo list has arrived. Before that a count would be a guess. */
  hasList: boolean;
}

/** On a new phone: an album of the lost one that has nothing to show. It may be on its way, so "0 photos" would read as a loss. An album with an end time is one the person's phone let go, so it is not coming back. */
function isComingBack(card: AlbumCard): boolean {
  const kept = card.folder.keptForPerson;
  return isEmpty(card) && kept !== undefined && kept.endsAt === undefined;
}

function isEmpty({ count }: AlbumCard): boolean {
  return count.photos + count.videos === 0;
}

function albumCard(card: AlbumCard, facts: AlbumCardFacts) {
  const { folder } = card;
  const { waiting, fresh, hasList } = facts;
  const { cover } = card;
  const isComing = isComingBack(card);
  const albumItems = isComing ? copy("gallery.photos_may_come") : itemsText(card.count);
  // Nobody can add to an album that is only looked at, still coming back, or that the person is out of.
  const canAdd = !isComing && !hasLeft(folder) && !isOnlyLookedAt(folder);
  // Without the count, photos whose small picture is not here would look like an empty album.
  const isKnownEmpty = hasList && isEmpty(card);
  const plus = canAdd && isKnownEmpty ? html`<span aria-hidden="true">＋</span>` : nothing;
  const label = hasList
    ? copy("gallery.photo_2", { name: folder.name, items: albumItems })
    : folder.name;
  return html`<li>
    <a
      class="ui-focus group block rounded-2xl"
      href="/albums/${folder.id}"
      data-album-card=${folder.id}
      aria-label=${label}
    >
      <div class="relative aspect-square overflow-hidden rounded-2xl bg-subtle ring-1 ring-line">
        ${
          cover
            ? html`<img
                class="h-full w-full object-cover transition duration-200 group-hover:brightness-90"
                data-album-cover=${photoKey(cover.photo)}
                src=${cover.pictureUrl}
                alt=""
                referrerpolicy="no-referrer"
                loading="lazy"
              />`
            : html`<div class="flex h-full items-center justify-center text-3xl text-muted">
                ${plus}
              </div>`
        }
        ${
          waiting > 0
            ? html`<span
                class="absolute right-2 top-2 rounded-full bg-accent px-2 py-0.5 text-xs font-semibold text-on-fill"
                >${t("gallery.waiting", { waiting })}</span
              >`
            : null
        }
        ${
          fresh > 0
            ? html`<span class="ui-new absolute bottom-2 left-2"
                >${t("gallery.new_count", { count: fresh })}</span
              >`
            : null
        }
      </div>
      <p class="mt-2 truncate text-sm font-medium text-fg">${folder.name}</p>
      <p class="min-h-4 text-xs text-muted" data-album-items>
        ${hasList ? html`${albumItems} ${albumNote(folder)}` : nothing}
      </p>
    </a>
  </li>`;
}

/** What stands after the count of photos: the answer still to come, or the people. */
function albumNote(folder: FolderSummary) {
  if (!folder.pending) return peopleCount(folder);
  return html`·
    <span class="font-semibold text-warn-fg">${t("member.waiting_for_admin")}</span>`;
}

function newAlbumTile() {
  return html`<li>
                <button
                  class="ui-focus flex aspect-square w-full flex-col items-center justify-center gap-1 rounded-2xl border-2 border-dashed border-brand/70 text-sm text-fg hover:border-brand hover:bg-brand/10"
                  @click=${() => void newAlbum()}
                >
                  <span class="text-2xl text-brand" aria-hidden="true">＋</span>
                  ${t("gallery.new_album")}
                </button>
</li>`;
}

interface AlbumGridOptions {
  seenNow: SeenContext;
  archived: FolderSummary[];
  /** The archived list is read: no more albums will turn up. */
  canChange: boolean;
  /** What happened to albums that are gone. */
  notices: TemplateResult | typeof nothing;
}

const ALBUM_CARDS = "grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4";

/** What stands on Albums where the cards would. */
function noCards(page: PhotosPage) {
  const isLoading = page.foldersLoading && page.error === null;
  return isLoading ? loadingAlbums() : scopeEmptyState(page, { kind: "all" }, null);
}

export function albumGridBody(page: PhotosPage, options: AlbumGridOptions) {
  const scope: PhotoScope = { kind: "all" };
  const cards = albumCards(page.folders, page.photos);
  const drop = dropHandlers(scope);
  const answers = page.isKidMode ? nothing : answersFor([...page.folders, ...options.archived]);
  return html`
    <div
      class="space-y-5"
      @dragenter=${drop.enter}
      @dragover=${drop.over}
      @dragleave=${drop.leave}
      @drop=${drop.drop}
    >
      ${pageHeader(page, { line: tabsOnceUseful(page, "album") })}
      ${page.isKidMode ? nothing : dropOverlay(page, scope)}
      ${pageNotices(page, { scope: "all", goneAlbums: options.notices })}
      ${answers}
      ${page.foldersError === null ? null : loadErrorBanner(page)}
      ${
        cards.length === 0
          ? noCards(page)
          : html`<ul
              class=${ALBUM_CARDS}
              aria-label=${copy("gallery.albums")}
            >
              ${repeat(
                cards,
                (card) => card.folder.id,
                (card) =>
                  albumCard(card, {
                    waiting:
                      card.folder.role === "creator" && !page.isKidMode
                        ? page.requests.filter((r) => r.folderId === card.folder.id).length
                        : 0,
                    fresh: newCount(options.seenNow, page.photos, [card.folder.id]),
                    hasList: page.hasList,
                  }),
              )}
              ${page.isKidMode ? nothing : unlessSomebodys(newAlbumTile)}
            </ul>`
      }
      ${page.isKidMode ? nothing : archivedSection(options.archived, options.canChange)}
    </div>
  `;
}

/** Photos → Albums: one cover card per album; tap one to see its photos. */
export function albumGridView() {
  return pageView((page) =>
    watch(seenActor, (s) =>
      watch(foldersActor, (f) => {
        const lists = foldersViewModel(f);
        const { archived, canChange } = lists;
        const notices = deletedNotices(lists);
        return albumGridBody(page, { seenNow: s.context, archived, canChange, notices });
      }),
    ),
  );
}

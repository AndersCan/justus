import { html, nothing, type TemplateResult } from "lit-html";
import { Directive, directive } from "lit-html/directive.js";
import { arrivalFocus } from "./arrival-focus";
import { takenMonthLine } from "./taken-month";
import { repeat } from "lit-html/directives/repeat.js";
import { watch } from "@mantaq/lit";
import { onOutput } from "@mantaq/sugar";
import type { FolderSummary, JoinRequest, Photo, SyncMember, SyncStatus } from "@justus/core";
import {
  gallery,
  galleryActor,
  galleryViewModel,
  shownPhotos,
  photoKey,
  sourceName,
  type GalleryActor,
  type AddBatch,
} from "../machines/gallery-machine";
import { connectionGivenUp, reachActor } from "../machines/reach-hint-machine";
import { photoTile as pictureTile } from "#design/components/photo-tile.ts";
import { presenceDotClass } from "#design/components/presence-dot.ts";
import { syncActor } from "../machines/sync-machine";
import { folders, foldersActor, foldersViewModel } from "../machines/folders-machine";
import { friendsActor } from "../machines/friends-machine";
import { addAsksOf, requestRowOf, type RequestRow } from "../utils/people";
import { type AskToPutAway, people, peopleActor, peopleBusy } from "../machines/people-machine";
import { presenceClockActor } from "../machines/presence-clock-machine";
import { presenceOf, type PresenceClock } from "../utils/presence";
import { requestsActor } from "../machines/requests-machine";
import { prefs, prefsActor } from "../machines/prefs-machine";
import { formatFullDate, formatRelative } from "../utils/time";
import { videoLength } from "../utils/video-words";
import { unreachableMember } from "../utils/reach-hint";
import { backTo, currentPage, open, ownLink } from "../machines/router-machine";
import { countItems, itemsText } from "../utils/items-text";
import { photoWait, type PhotoWait } from "../utils/photo-wait";
import { dotMembers, showsAdderDots, tileAdder, type TileAdder } from "../utils/adder-dot";
import { memberColor } from "../utils/palette";
import { newPhotosFrom } from "../utils/new-photos-from";
import { gridColsFor, type Density } from "../utils/gallery-density";
import {
  addTargets,
  albumCards,
  groupPhotos,
  photosInScope,
  sortPhotos,
  type AlbumCard,
  type PhotoScope,
  type PhotoSort,
} from "../utils/photo-scope";
import { gridMotion } from "./grid-motion";
import { holdAnchor, photoAnchor } from "./photo-anchor";
import { presenceDots } from "./presence-dots";
import { clashFriend, shownName } from "../utils/people";
import { errorBanner } from "./error-banner";
import { startAlbum } from "./start-album";
import { NO_ALBUM_YET } from "../add-video/create-add-video";
import { addVideosButton, videoAddRows } from "./video-add-rows";
import { batchSummary, imageFiles, planAdd } from "../utils/add-photos";
import { toast } from "./toast";
import {
  addableAlbum,
  addableVideos,
  addFiles,
  addVideos,
  inNativeShell,
  pickedVia,
  pickedPhotosInput,
  pickPhotos,
  pickVideosAhead,
  pickerInput,
  startAdd,
  picksVideosWithPhotos,
} from "./photo-picker";
import { ownerShown } from "../utils/invite-link";
import { joinActor, joinedNow } from "../machines/sharing/join-request";
import { stillToDropLine } from "./still-to-drop";
import {
  adminChangedNotice,
  joinedNotice,
  whoJoinedNotice,
  whoJoinedNotices,
  whoLeftNotice,
} from "./notices";
import { adminName, inviteRow, knownAdminName, waitingForAdmin } from "./invite";
import { pendingAsks } from "./albums";
import { openLightbox } from "./lightbox";
import { tabs } from "./tabs";
import { lookedAt } from "./looked-at";
import "./new-photos";
import { isNewPhoto, newCount, seenActor, type SeenContext } from "../machines/seen-machine";
import { sharedPhotos } from "../machines/shared-photos-machine";
import { pickedPhotos } from "../machines/picked-photos-machine";
import { addableAlbums } from "./share-to-album";

import { copy, t } from "../copy/copy";
// Adding photos happens inside an album, or on Photos > All and Added by me
// where the sheet names the album before anything is added. Check the album can take them (before any picker
// opens, so a dead end never costs a pick), pick one or many, then hand the
// batch to the gallery actor, which adds them one by one with progress in
// the gallery batch.
//
// In the native shell (Android/iOS WebView) the file input is dead (those
// hosts have no onShowFileChooser), so the host picks (`justus.media`) and
// stages the files where the worklet can import them. In a browser the
// chosen files are posted to the worklet's `POST /photos` route.
const foldersNow = () => foldersActor.snapshot().context.folders;

const albumName = (folderId?: string) =>
  foldersNow().find((f) => f.id === folderId)?.name ?? copy("gallery.the_album");

/** "New album" from Photos: name it in a sheet, then open it, ready for photos. */
async function newAlbum() {
  const id = await startAlbum(
    copy("gallery.start_one_per_trip_family"),
    copy("gallery.create_album"),
  );
  if (id) open(`/albums/${id}`);
}

/** "All albums" steps back when the album was opened from the grid, so Back does not reopen it. */
function allAlbumsLink() {
  return html`<a
    class="text-sm text-muted hover:text-fg"
    href="/albums"
    @click=${(e: MouseEvent) => {
      if (!ownLink(e)) return;
      e.preventDefault();
      backTo("/albums");
    }}
    >${t("gallery.all_albums")}</a
  >`;
}

/** Drag-and-drop and paste (browser/desktop): same batch path as the picker,
 * and only into the album on screen. */
function addDropped(scope: PhotoScope, files: FileList | File[] | null | undefined) {
  const images = imageFiles(files);
  const videos = addableVideos(files);
  if (images.length + videos.length === 0) {
    toast(copy("gallery.only_photos_can_be_added"));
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
  addFiles(folderId, { images, videos });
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
    const pasted = e.clipboardData?.files;
    const files = [...imageFiles(pasted), ...addableVideos(pasted)];
    if (files.length === 0) return;
    e.preventDefault();
    addDropped(scope, files);
  });
}

/** Long enough to read "· N already there"; the timer still ends it if nobody taps Dismiss. */
const DUPLICATES_TOAST_MS = 10_000;
/** A batch this small that ends on its own album page needs no toast (#661). */
const QUIET_BATCH_BELOW = 5;

// When a batch ends, say what happened wherever she is (a batch with
// duplicates stays up longer); one with failures keeps its card in the add
// row (with Retry) until dismissed.
let wasRunning = false;
galleryActor.on("change", {
  fn: (snapshot) => {
    const batch = snapshot.context.batch;
    const finished = wasRunning && batch !== null && !batch.running;
    wasRunning = batch?.running ?? false;
    if (!finished) return;
    if (pickedVia() === "shared") sharedPhotos.addEnded(batch.failed.length);
    const failed = batch.failed.length > 0;
    const camera = pickedVia() === "camera";
    const scope = routeScope();
    const onAlbum = scope?.kind === "album" && scope.id === batch.folderId;
    const route = currentPage()?.route;
    const rowHere =
      (route === "gallery" || route === "mine") && addRowBatchAlbum(foldersNow(), batch) !== null;
    const folderId = batch.folderId as string;
    const album = albumName(batch.folderId);
    if (failed && (onAlbum || rowHere)) return;
    const takeAnother =
      camera && !failed && scope
        ? { label: copy("gallery.take_another"), run: () => void startAdd(folderId, "camera") }
        : undefined;
    const action =
      takeAnother ??
      (onAlbum
        ? { label: copy("gallery.dismiss"), run: () => {} }
        : {
            label: copy("add_photos.open_album", { album }),
            run: () => open(`/albums/${folderId}`),
          });
    const quiet = onAlbum && !camera && batch.duplicates === 0 && batch.total < QUIET_BATCH_BELOW;
    if (!quiet) {
      toast(batchSummary(batch, album), {
        action,
        ...(batch.duplicates > 0 ? { duration: DUPLICATES_TOAST_MS } : {}),
      });
    }
    if (!failed) gallery.dismissBatch();
  },
});

/** What the Photos page knows of the album list. */
function albumListOf(f: Parameters<typeof foldersViewModel>[0]) {
  const { state, settled, folders, error } = foldersViewModel(f);
  return {
    folders,
    /** The album list has not arrived yet; a failed or busy list is not loading. */
    foldersLoading: state === "albumsNotLoaded" || state === "loadingAlbums",
    foldersSettled: settled,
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
  prefs: { density: Density; sort: PhotoSort },
) {
  return {
    ...galleryViewModel(g, status),
    ...albums,
    status,
    lastSync: g.context.lastSyncAt ?? null,
    batch: g.context.batch,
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
            body(
              photosPageOf(g, albumListOf(f), ss.context.status, q.context.requests, {
                density: p.context.density,
                sort: p.context.sort,
              }),
            ),
          ),
        ),
      ),
    ),
  );
}

/** Empty-state illustration for the empty state. */
function emptyIllustration(className = "") {
  return html`<svg
    width="120"
    height="120"
    viewBox="0 0 120 120"
    fill="none"
    aria-hidden="true"
    class="mx-auto mb-4 ${className}"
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
  const src = photo.thumbUrl ?? photo.url;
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
  return html`
    <figure
      data-motion-key=${photoKey(photo)}
      data-photo-tile=${photoKey(photo)}
      class="group relative m-0 cursor-pointer overflow-hidden bg-black focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 focus-visible:ring-inset"
      role="button"
      tabindex="0"
      aria-label=${tileName(photo, { adder })}
      ${scope === "album" ? lookedAt(photo) : nothing}
      @click=${() => openLightbox(photo, within)}
      @keydown=${(e: KeyboardEvent) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          openLightbox(photo, within);
        }
      }}
    >
      ${tilePicture(photo)}
      ${adder === undefined ? nothing : adderDot(adder)}
      ${watch(seenActor, (s) =>
        isNewPhoto(s.context, photo)
          ? html`<span class="ui-new pointer-events-none absolute left-1.5 top-1.5"
              >${t("gallery.new_photo")}</span
            >`
          : nothing,
      )}
    </figure>
  `;
}

/** Switch between the real timeline (date taken) and the Justus one (date
 * added). A radio group: it changes how the grid below is ordered. */
function sortControl(sort: PhotoSort) {
  const option = (value: PhotoSort, label: string) => {
    const on = sort === value;
    return html`<button
      class="ui-focus min-h-8 rounded-md px-3 text-xs font-medium transition ${
        on ? "bg-surface text-fg shadow-sm ring-1 ring-line" : "text-muted hover:text-fg"
      }"
      role="radio"
      aria-checked=${on ? "true" : "false"}
      @click=${() => prefs.setSort(value)}
    >
      ${label}
    </button>`;
  };
  return html`<div class="flex items-center justify-end gap-2">
    <span class="text-xs text-muted" id="photo-sort-label">${t("gallery.sort_by")}</span>
    <div
      class="inline-flex gap-0.5 rounded-lg bg-subtle p-0.5"
      role="radiogroup"
      aria-labelledby="photo-sort-label"
    >
      ${option("added", copy("gallery.date_added"))} ${option("taken", copy("gallery.date_taken"))}
    </div>
  </div>`;
}

/** The timeline, newest first: by date added ("Recently added", then months)
 * or by date taken (months). */
function photoTimeline(
  photos: Photo[],
  sort: PhotoSort,
  density: Density,
  members?: readonly SyncMember[],
  scope?: PhotoScope["kind"],
) {
  const ordered = sortPhotos(photos, sort);
  return repeat(
    groupPhotos(ordered, sort),
    (group) => group.label,
    (group) => html`
      <div class="mt-6 first:mt-0">
        <h2
          data-motion-key=${"group:" + group.label}
          data-photo-group=${group.label}
          tabindex="-1"
          class="mb-2 flex items-baseline gap-2 text-sm font-semibold text-fg outline-none"
        >
          <span>${group.label}</span>
          <span class="text-xs font-normal text-muted">${group.photos.length}</span>
        </h2>
        ${sort === "added" ? takenMonthLine(group) : nothing}
        <div class="grid ${gridColsFor(density)} gap-0.5 overflow-hidden rounded-xl">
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
}

/** What the grid and the photo anchor treat as a new page: a switch holds nothing. */
function photoSettle(scope: PhotoScope, options: PhotoSettleView): string {
  const scopeKey = scope.kind === "album" ? `album:${scope.id}` : scope.kind;
  return `${scopeKey}|${options.sort}|${options.density}`;
}

/** A scope's photos, read straight from the actor so tiles and their
 * month headings keep their elements (and loaded images) and move together
 * when photos arrive or leave. */
export function scopePhotos(
  actor: GalleryActor,
  view: {
    scope: PhotoScope;
    sort: PhotoSort;
    density: Density;
    empty: () => unknown;
    members?: readonly SyncMember[];
  },
) {
  return watch(actor, (s) => {
    const photos = photosInScope(shownPhotos(s.context), view.scope);
    const members = view.members !== undefined && showsAdderDots(photos) ? view.members : undefined;
    const keys = sortPhotos(photos, view.sort).map(photoKey);
    const settle = photoSettle(view.scope, view);
    return html`<div
      class="space-y-5"
      data-album-photos
      ${gridMotion({ keys, settle, hold: holdAnchor })}
    >
      ${
        photos.length === 0
          ? view.empty()
          : html`
              ${sortControl(view.sort)}
              ${photoTimeline(photos, view.sort, view.density, members, view.scope.kind)}
              <footer class="pt-6 text-center text-xs text-muted">
                ${itemsText(countItems(photos))}
              </footer>
            `
      }
    </div>`;
  });
}

const NAMED_AT_MOST = 4;

export function presenceStrip(
  status: SyncStatus,
  lastSync: number | null,
  connectingTo: string | undefined,
  clock: PresenceClock,
) {
  const alone = status.members.length <= 1;
  // Members first, self at index 0 (always "connected" to itself).
  const connected = status.members
    .slice(1)
    .filter((m) => presenceOf(m, clock) === "connected").length;
  // `peers` counts any swarm connection (not only members), so presence is
  // read from the member list.
  const online = connected > 0;
  const connecting = !online && !alone && connectingTo !== undefined;
  const dotLabel = online
    ? copy("gallery.connected_now", { connected })
    : alone
      ? copy("gallery.only_you_so_far_invite")
      : connecting
        ? connectingTo
          ? copy("gallery.connecting_to", { name: connectingTo })
          : copy("gallery.connecting")
        : copy("gallery.nobody_connected_right_now");
  const dotPulse = online || alone || connecting ? "" : "animate-pulse motion-reduce:animate-none";
  const dotClass = connecting
    ? presenceDotClass("neutral", "md")
    : `h-2 w-2 rounded-full ${online ? "bg-ok" : "bg-warn"}`;
  return html`
    <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted">
      <span class="inline-flex items-center gap-1.5">
        <span class="${dotClass} ${dotPulse}"></span>
        ${dotLabel}
      </span>
      ${lastSync ? html`<span class="text-xs">${t("gallery.updated", { when: formatRelative(lastSync) })}</span>` : null}
    </div>
  `;
}

/** "With Ben, Cy": the other people in the album, each beside their colour. Named as Members names them. */
export function whoIsIn(status: SyncStatus, friends: Readonly<Record<string, string>>) {
  const others = status.members.slice(1);
  if (others.length === 0) return undefined;
  const named = others.length > NAMED_AT_MOST ? others.slice(0, NAMED_AT_MOST - 1) : others;
  const more = others.length - named.length;
  const shown = named.map((m, index) => {
    const name = shownName(m, friends);
    const friend = m.identity !== undefined && friends[m.identity] !== undefined;
    const clash = friend ? undefined : clashFriend(name, friends);
    const label = clash === undefined ? name : copy("album.not_your_friend", { clash });
    const separator = index < named.length - 1 || more > 0 ? ", " : "";
    return {
      key: m.key,
      color: m.color,
      name: `${label}${separator}`,
    };
  });
  const moreText = more > 0 ? t("invite.more", { count: more }) : nothing;
  return html`<p
    class="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted"
    data-who-is-in
  >
    ${t("gallery.with")} ${presenceDots(shown, status.folder.id)}
    ${moreText}
  </p>`;
}

/**
 * `lead` (the solo Admin's next step) sits above the illustration, so the invite stays in the first
 * screen on a phone; there the illustration yields to it, and wider screens keep it.
 */
function emptyState(title: string, body: string, actions: unknown, lead: unknown = null) {
  return html`
    <div class="ui-card mt-4 px-6 py-6 text-center sm:py-10">
      ${lead}
      ${emptyIllustration(lead === null ? "" : "hidden sm:block")}
      <h2 class="text-xl font-semibold text-fg">${title}</h2>
      <p class="mx-auto mt-2 max-w-sm text-sm text-fg">${body}</p>
      <div class="mt-5 flex flex-wrap justify-center gap-2">${actions}</div>
    </div>
  `;
}

/** "Add photos to <album>": the only way in, so the album is always named. */
function addButton(page: PhotosPage, album: FolderSummary) {
  const running = page.batch?.running ?? false;
  const thisAlbum = running && page.batch?.folderId === album.id;
  return html`<wa-button
    variant="brand"
    class="min-w-0 max-w-full"
    ?disabled=${page.busy || !page.settled || running}
    data-add-photos
    @click=${() => void startAdd(album.id)}
  >
    ${
      thisAlbum && page.batch
        ? copy("gallery.adding", { current: page.batch.done + 1, total: page.batch.total })
        : addToAlbumLabel(album.name)
    }
  </wa-button>`;
}

function addToAlbumLabel(name: string): string {
  return picksVideosWithPhotos()
    ? copy("gallery.add_photos_or_videos_to", { name })
    : copy("gallery.add_photos_to", { name });
}

function addLabel() {
  return picksVideosWithPhotos() ? t("gallery.add_photos_or_videos") : t("gallery.add_photos");
}

/** Native shell only: snap a photo straight into the album. */
function cameraButton(page: PhotosPage, album: FolderSummary) {
  if (!inNativeShell()) return null;
  return html`<button
    class="ui-btn-ghost inline-flex shrink-0 items-center"
    aria-label=${copy("gallery.take_a_photo_for", { name: album.name })}
    title=${copy("gallery.take_a_photo_for", { name: album.name })}
    ?disabled=${page.busy || !page.settled || (page.batch?.running ?? false)}
    @click=${() => void startAdd(album.id, "camera")}
  >
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path
        d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"
      />
      <circle cx="12" cy="13" r="3" />
    </svg>
  </button>`;
}

/** The Admin's name for the middle of a sentence, "the Admin" when this device doesn't know it. */
function midSentenceAdmin(page: { status: SyncStatus | null }, album: { id: string }): string {
  return page.status?.folder.id === album.id ? adminName(page.status) : copy("gallery.the_admin");
}

/** What a Viewer reads in place of the add row; names the Admin when this device knows them. */
export function viewerLine(page: { status: SyncStatus | null }, album: { id: string }): string {
  const admin = midSentenceAdmin(page, album);
  const who = admin === "the Admin" ? copy("gallery.the_admin_2") : admin;
  return copy("gallery.you_re_a_viewer_you", { who });
}

/** Under the Viewer's line: the ask to add photos, its answer and the button. The answer sits in a
 * live region that is on the page before the answer arrives, so a screen reader announces it. */
function askToAdd(page: PhotosPage, album: FolderSummary) {
  // The backend refuses an ask on an album with a notice.
  if (album.notice !== undefined) return null;
  const who = midSentenceAdmin(page, album);
  const busy = !page.foldersSettled;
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

/** The album's add row: the picker and the camera, then Copy/Send while the Admin is alone.
 * Or, when this device can't add here, why not. */
export function albumAddRow(page: PhotosPage, album: FolderSummary) {
  // The status region is the same element in every state, so the removed line is announced as it arrives.
  const removed = album.notice?.kind === "removed";
  // Visually hidden while empty, so it takes no room in the spaced column.
  return html`<div class=${removed ? "text-sm text-muted" : "sr-only"} role="status">
      ${removed ? t("gallery.you_re_no_longer_in", { name: album.name }) : nothing}
    </div>${removed ? nothing : albumAddBody(page, album)}`;
}

/** The add row for an album that is still joined: kept out of albumAddRow so its status region stays put. */
function albumAddBody(page: PhotosPage, album: FolderSummary) {
  const plan = planAdd(album.id, page.folders, page.status);
  if (plan.kind === "unknown") {
    return html`<p class="text-sm text-muted">${t("gallery.getting_your_access")}</p>`;
  }
  if (plan.kind === "viewer") {
    return html`<p class="text-sm text-muted">${viewerLine(page, album)}</p>
      ${askToAdd(page, album)}`;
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
  const row = html`<div class="flex flex-wrap items-center gap-x-3 gap-y-1.5">
    ${pickerInput(album.id)}
    <div class="flex min-w-0 max-w-full gap-2">
      ${cameraButton(page, album)} ${addButton(page, album)}
    </div>
    ${addVideosButton({ press: () => void addVideos(album.id) })}
  </div>`;
  const progress = html`${addProgress(page.batch, album)}${videoAddRows([album.id])}`;
  const solo = soloInviteStatus(page, album);
  // An empty album shows the solo invite above its empty state instead (scopeEmptyState).
  if (solo === undefined || isEmptyAlbum(page, album)) return html`${row}${progress}`;
  return html`${row}${progress}
    <p class="mt-2 text-sm text-muted">${t("gallery.alone_next_step")}</p>
    <div class="mt-2">${inviteRow(solo.folder, solo.name)}</div>`;
}

/** The album's status when its only member is this Admin and its invite is ready: the next step is inviting. */
function soloInviteStatus(page: PhotosPage, album: FolderSummary) {
  const status = page.status?.folder.id === album.id ? page.status : undefined;
  if (status === undefined) return undefined;
  const invitable = status.folder.role === "creator" && status.folder.invite !== undefined;
  const alone = album.members <= 1 && status.members.length <= 1;
  return invitable && alone ? status : undefined;
}

/** Empty only once the photos have loaded: while they load, the list is empty too but says nothing yet. */
function isEmptyAlbum(page: PhotosPage, album: FolderSummary) {
  if (page.state === "loadingPhotos" || page.state === "photosNotLoaded") return false;
  return photosInScope(page.photos, { kind: "album", id: album.id }).length === 0;
}

/** Under the add row: progress while this album adds, then its failures (with Retry) if any. */
function addProgress(batch: AddBatch | null, folder: FolderSummary) {
  if (!batch || batch.folderId !== folder.id) return null;
  const album = folder.name;
  if (batch.running) {
    return html`<div class="mt-2" role="status">
      <p class="text-sm text-muted">${copy("gallery.you_can_leave_this_page")}</p>
      <div
        class="mt-2 h-1.5 overflow-hidden rounded-full bg-subtle"
        role="progressbar"
        aria-label=${copy("gallery.adding_photos")}
        aria-valuemin="0"
        aria-valuemax=${batch.total}
        aria-valuenow=${batch.done}
      >
        <div
          class="h-full rounded-full bg-accent transition-all duration-300"
          style="width: ${Math.round((batch.done / batch.total) * 100)}%"
        ></div>
      </div>
    </div>`;
  }
  if (batch.failed.length === 0) return null;
  const names = batch.failed.map((f) => sourceName(f.source)).filter(Boolean);
  return html`<div
    class="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-surface p-4 ring-1 ring-danger/40"
    role="alert"
  >
    <div class="min-w-0">
      <p class="text-sm font-medium text-fg">${batchSummary(batch, album)}</p>
      ${
        names.length
          ? html`<p class="mt-0.5 truncate text-xs text-muted">${names.join(", ")}</p>`
          : null
      }
    </div>
    <div class="flex shrink-0 gap-2">
      <button class="ui-btn-ghost" @click=${() => gallery.dismissBatch()}>
        ${t("gallery.dismiss")}
      </button>
      <button class="ui-btn-primary" @click=${() => gallery.retryFailed()}>
        ${t("gallery.retry")}
      </button>
    </div>
  </div>`;
}

/** Shown over the page while photos are dragged onto it. */
export function dropOverlay(page: PhotosPage, scope: PhotoScope) {
  const plan = scope.kind === "album" ? planAdd(scope.id, page.folders, page.status) : null;
  const [title, detail] = !plan
    ? [copy("gallery.open_an_album_to_add_2"), copy("gallery.photos_always_go_into_one")]
    : plan.kind === "direct"
      ? [copy("gallery.drop_to_add_to", { albumName: albumName(plan.folderId) })]
      : plan.kind === "unknown"
        ? [copy("gallery.getting_your_access")]
        : [
            copy("gallery.you_can_t_add_to", { name: plan.album.name }),
            copy("gallery.ask_the_admin_or_start"),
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

export function scopeEmptyState(page: PhotosPage, scope: PhotoScope, album: FolderSummary | null) {
  if (album?.notice?.kind === "removed") {
    return emptyState(
      copy("gallery.removed_empty_title"),
      copy("gallery.removed_empty_body", { name: album.name }),
      null,
    );
  }
  if (album) {
    const canAdd = addTargets([album]).length > 0;
    const solo = soloInviteStatus(page, album);
    return emptyState(
      copy("gallery.no_photos_in_this_album"),
      canAdd ? copy("gallery.add_the_first_one_with") : copy("gallery.photos_show_up_here_when"),
      nothing,
      solo
        ? html`<div class="mb-5 w-full">
            <p class="text-sm text-muted">${t("gallery.alone_next_step")}</p>
            <div class="mt-2">${inviteRow(solo.folder, solo.name)}</div>
          </div>`
        : null,
    );
  }
  if (page.folders.length === 0) {
    if (page.foldersLoading) return loadingGrid();
    if (page.foldersError !== null) return null;
    return emptyState(
      copy("gallery.no_photos_yet"),
      copy("gallery.start_an_album_for_a"),
      html`<wa-button variant="brand" @click=${() => void newAlbum()}
          >${t("gallery.start_an_album")}</wa-button
        >
        <a class="ui-btn-ghost inline-flex items-center" href="/join"
          >${t("gallery.join_with_an_invite_link")}</a
        >`,
    );
  }
  const canAdd = addTargets(page.folders).length > 0;
  if (scope.kind === "mine") {
    return emptyState(
      copy("gallery.you_haven_t_added_any"),
      copy("gallery.open_an_album_and_add"),
      canAdd ? openAlbumAction(page.folders) : null,
    );
  }
  return emptyState(
    copy("gallery.no_photos_yet"),
    canAdd ? copy("gallery.open_an_album_to_add_3") : copy("gallery.photos_show_up_here_when_2"),
    canAdd ? openAlbumAction(page.folders) : null,
  );
}

type PhotoTab = PhotoScope["kind"];

function photoTabs(active: PhotoTab) {
  return tabs(
    copy("gallery.show_photos"),
    [
      { id: "all", label: copy("gallery.all"), href: "/" },
      { id: "mine", label: copy("gallery.added_by_me"), href: "/mine" },
      { id: "album", label: copy("gallery.albums"), href: "/albums" },
    ],
    active,
  );
}

/** Title, Refresh, tabs, and on All and Added by me the Add photos row. */
function pageHeader(page: PhotosPage, active: PhotoTab) {
  return html`
    <div class="flex items-center justify-between gap-3">
      <h1 class="text-2xl font-semibold tracking-tight text-fg">${t("gallery.photos")}</h1>
      <button
        class="ui-btn-ghost shrink-0"
        ?disabled=${page.busy || page.state === "loadingPhotos" || page.fatal}
        @click=${() => gallery.load()}
      >
        ${t("gallery.refresh")}
      </button>
    </div>
    ${photoTabs(active)} ${active === "album" ? null : photosAddRow(page)}
  `;
}

/** The album a running or failed batch shows under Add photos; null with no album to add to or no batch. */
function addRowBatchAlbum(folders: FolderSummary[], batch: AddBatch | null): FolderSummary | null {
  if (!batch || addableAlbums(folders).length === 0) return null;
  return folders.find((f) => f.id === batch.folderId) ?? null;
}

/** "Add photos" on All and Added by me: pick first, the sheet asks which album. */
export function photosAddRow(page: PhotosPage) {
  if (addableAlbums(page.folders).length === 0) return null;
  const running = page.batch?.running ?? false;
  const album = addRowBatchAlbum(page.folders, page.batch);
  return html`<div class="mt-3">
    ${pickedPhotosInput(pickedPhotos.picked)}
    <div class="flex flex-wrap items-center gap-2">
    <wa-button
      variant="brand"
      class="min-w-0 max-w-full"
      ?disabled=${page.busy || !page.settled || running}
      data-add-photos
      @click=${() => void pickPhotos(pickedPhotos.picked)}
    >
      ${
        running && page.batch
          ? copy("gallery.adding", { current: page.batch.done + 1, total: page.batch.total })
          : addLabel()
      }
    </wa-button>
      ${addVideosButton({
        busy: page.busy || !page.settled,
        press: () => void pickVideosAhead(pickedPhotos.picked),
      })}
    </div>
    ${album ? addProgress(page.batch, album) : null}
    ${videoAddRows([NO_ALBUM_YET, ...page.folders.map((folder) => folder.id)])}
  </div>`;
}

/** What the album's join line says: the oldest asker by name unless it copies a friend's name, or the count when several wait. */
export function requestLineText(oldest: RequestRow, waiting: number): TemplateResult {
  if (waiting > 1) return t("ask_toast.people_want_to_join", { count: waiting });
  if (oldest.clash !== undefined) return t("gallery.someone_wants_to_join");
  return t("gallery.name_wants_to_join", { name: oldest.name });
}

/** Who is waiting to join this album, in words. */
function requestLine(albumId: string, text: TemplateResult) {
  return html`<p
    class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-fg"
    data-request-line
  >
    <a class="ui-link" href="/sharing/${encodeURIComponent(albumId)}">${text}</a>
  </p>`;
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
            items: itemsText(waitsFor.count),
            name: waitsFor.phones[0]!.name,
          })
        : t("gallery.photos_wait_for_many", {
            items: itemsText(waitsFor.count),
            phones: waitsFor.phones.length,
          });
  return html`<p class="text-sm text-muted" data-photo-wait>
    ${coming === undefined ? null : t("gallery.photos_coming", { items: itemsText(coming) })}${
      coming !== undefined && waits !== null ? html`<span aria-hidden="true"> · </span>` : null
    }${waits}
  </p>`;
}

onOutput(peopleActor, (e) => {
  if (e.type !== "ALBUM_PAGE_LET_FAILED") return;
  const { folderId, name } = e.payload as { folderId: string; name: string };
  const action = copy("albums.verb_let_add_photos", { name });
  toast(copy("albums.couldn_t_try_again", { action, name: albumName(folderId) }));
});

onOutput(peopleActor, (e) => {
  if (e.type === "ASK_PUT_AWAY") {
    toast(copy("gallery.ask_put_away_toast", { name: (e.payload as { name: string }).name }));
  } else if (e.type === "ASK_NOT_PUT_AWAY") {
    toast(copy("gallery.ask_put_away_failed", { name: (e.payload as { name: string }).name }));
  }
});

/** Not now on an ask card: the sheet closes, then the ask is put away. */
function putAwayFromCard(folderId: string, ask: AskToPutAway) {
  return () => {
    people.close();
    people.putAskAway(folderId, ask);
  };
}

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
                    @click=${() => {
                      // A change left from the Sharing page can leave the sheet open; this tap is from the album page.
                      people.close();
                      people.letViewerAddPhotos(status.folder.id, key, name);
                    }}
                  >
                    ${t("album.let_add_photos", { name })}
                  </button>
                  <button
                    class="ui-btn-ghost"
                    data-ask-not-now=${key}
                    ?disabled=${peopleBusy(p)}
                    @click=${putAwayFromCard(status.folder.id, { memberKey: key, askedAt, name })}
                  >
                    ${t("gallery.ask_not_now")}
                  </button>
                </div>
              </li>`,
          )}
        </ul>`,
    );
  });
}

export function albumHeader(page: PhotosPage, album: FolderSummary) {
  const status = page.status?.folder.id === album.id ? page.status : undefined;
  const here = album.role === "creator" ? page.requests.filter((r) => r.folderId === album.id) : [];
  const waiting = here.length;
  const oldest = here.reduce<(typeof here)[number] | undefined>(
    (first, r) => (first === undefined || r.requestedAt < first.requestedAt ? r : first),
    undefined,
  );
  const slot =
    album.notice?.kind === "removed"
      ? null
      : oldest !== undefined
        ? requestLine(
            album.id,
            requestLineText(requestRowOf(oldest, friendsActor.snapshot().context.friends), waiting),
          )
        : status
          ? html`${watch(presenceClockActor, (pc) =>
              watch(reachActor, (r) =>
                presenceStrip(
                  status,
                  page.lastSync,
                  connectionGivenUp(r) ? undefined : (unreachableMember(status) ?? undefined),
                  pc.context,
                ),
              ),
            )}
            ${watch(friendsActor, (f) => whoIsIn(status, f.context.friends))}`
          : null;
  return html`
    <div class="space-y-2" data-motion-key="section:album">
      ${allAlbumsLink()}
      <div class="flex flex-wrap items-center justify-between gap-3">
        <h2
          class="min-w-0 truncate text-xl font-semibold tracking-tight text-fg outline-none"
          tabindex="-1"
          ${arrivalFocus(album.id)}
        >
          ${album.name}
        </h2>
        <a
          class="ui-btn-ghost inline-flex shrink-0 items-center gap-1.5"
          href="/sharing/${album.id}"
        >
          ${t("gallery.invite_members")}
        </a>
      </div>
      ${watch(joinActor, (j) =>
        joinedNow(j)?.folderId === album.id &&
        album.notice === undefined &&
        album.adminChanged === undefined &&
        !album.whoJoined?.length
          ? joinedNotice(album.name)
          : null,
      )}
      ${adminChangedNotice(album, !page.foldersSettled)}
      ${whoJoinedNotice(album, !page.foldersSettled)} ${whoLeftNotice(album, !page.foldersSettled)}
      ${album.notice === undefined && status ? addAsksBlock(status) : null}
      ${slot} ${album.notice === undefined && status ? stillToDropLine(status) : null}
      ${albumAddRow(page, album)}
      ${watch(seenActor, (s) => albumStatusBlock({ seen: s.context, page, album, status }))}
    </div>
  `;
}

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
}

/** The album's status block for this visit: its new-photos line and the photos-coming row. */
function albumStatusBlock(input: AlbumStatusInput) {
  const { seen, page, album, status } = input;
  const wait =
    album.notice === undefined && status
      ? photoWaitLine(
          photoWait(photosInScope(page.photos, { kind: "album", id: album.id }), status.members),
        )
      : undefined;
  return photoStatus({
    albumId: album.id,
    line: newPhotosLine({ seen, photos: page.photos, albumId: album.id }),
    wait,
  });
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

function loadingGrid() {
  return html`<div
    class="grid grid-cols-2 gap-0 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5"
    data-loading-tiles
  >
    ${Array.from(
      { length: 8 },
      () =>
        html`<div class="aspect-square animate-pulse bg-subtle motion-reduce:animate-none"></div>`,
    )}
  </div>`;
}

/** Why the photos or the album list did not load, with Retry, or Reload when the photos actor is dead. */
function loadErrorBanner(page: PhotosPage) {
  const failed = page.state === "couldNotLoadPhotos" || page.foldersError !== null;
  return errorBanner(
    page.error ?? page.foldersError,
    failed && !page.fatal
      ? () => {
          gallery.retry();
          folders.retry();
        }
      : undefined,
    page.fatal ? () => window.location.reload() : undefined,
  );
}

function photosBody(page: PhotosPage, scope: PhotoScope) {
  const { state } = page;
  const album =
    scope.kind === "album" ? (page.folders.find((f) => f.id === scope.id) ?? null) : null;
  const loading =
    (state === "loadingPhotos" || state === "photosNotLoaded") && page.photos.length === 0;
  const drop = dropHandlers(scope);
  const photos = loading
    ? loadingGrid()
    : scope.kind === "album" && !album
      ? null
      : scopePhotos(galleryActor, {
          scope,
          sort: page.sort,
          density: page.density,
          empty: () => scopeEmptyState(page, scope, album),
          members: dotMembers(scope, page.status),
        });
  return html`
    <div
      class="space-y-5"
      ${photoAnchor(photoSettle(scope, page))}
      data-vt=${scope.kind === "album" && album ? "album" : nothing}
      @dragenter=${drop.enter}
      @dragover=${drop.over}
      @dragleave=${drop.leave}
      @drop=${drop.drop}
    >
      ${dropOverlay(page, scope)} ${pageHeader(page, scope.kind)} ${waitingForAdmin()}
      ${scope.kind !== "album" ? pendingAsks() : null}
      ${scope.kind === "all" ? whoJoinedNotices(page.folders, !page.foldersSettled) : null}
      ${
        scope.kind === "album"
          ? album
            ? albumHeader(page, album)
            : html`${allAlbumsLink()}
                <p class="text-muted">${missingAlbumText(page)}</p>`
          : null
      }
      ${loadErrorBanner(page)}
      ${photos === null ? null : html`<div data-motion-key="section:photos">${photos}</div>`}
    </div>
  `;
}

/** The Photos page for one scope: every photo, only yours, or one album. */
export function galleryView(scope: PhotoScope) {
  return pageView((page) => photosBody(page, scope));
}

function albumCard(card: AlbumCard, waiting: number, fresh: number) {
  const { folder, cover } = card;
  const albumItems = itemsText(card.count);
  return html`<li>
    <a
      class="ui-focus group block rounded-2xl"
      href="/albums/${folder.id}"
      data-album-card=${folder.id}
      aria-label=${copy("gallery.photo_2", { name: folder.name, items: albumItems })}
    >
      <div class="relative aspect-square overflow-hidden rounded-2xl bg-subtle ring-1 ring-line">
        ${
          cover
            ? html`<img
                class="h-full w-full object-cover transition duration-200 group-hover:brightness-90"
                src="${cover.thumbUrl ?? cover.url}"
                alt=""
                referrerpolicy="no-referrer"
                loading="lazy"
              />`
            : html`<div class="flex h-full items-center justify-center text-3xl text-muted">
                <span aria-hidden="true">＋</span>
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
      <p class="text-xs text-muted" data-album-items>
        ${albumItems}
        ${
          folder.pending
            ? html` ·
                <span class="font-semibold text-warn-fg"
                  >${t("gallery.waiting_for_approval_2")}</span
                >`
            : html` ${t("gallery.member", { members: folder.members })}`
        }
      </p>
    </a>
  </li>`;
}

export function albumGridBody(page: PhotosPage, seenNow: SeenContext) {
  const scope: PhotoScope = { kind: "all" };
  const cards = albumCards(page.folders, page.photos);
  const drop = dropHandlers(scope);
  return html`
    <div
      class="space-y-5"
      @dragenter=${drop.enter}
      @dragover=${drop.over}
      @dragleave=${drop.leave}
      @drop=${drop.drop}
    >
      ${dropOverlay(page, scope)} ${pageHeader(page, "album")}
      ${page.foldersError === null ? null : loadErrorBanner(page)}
      ${
        cards.length === 0
          ? scopeEmptyState(page, scope, null)
          : html`<ul
              class="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4"
              aria-label=${copy("gallery.albums")}
            >
              ${repeat(
                cards,
                (card) => card.folder.id,
                (card) =>
                  albumCard(
                    card,
                    card.folder.role === "creator"
                      ? page.requests.filter((r) => r.folderId === card.folder.id).length
                      : 0,
                    newCount(seenNow, page.photos, [card.folder.id]),
                  ),
              )}
              <li>
                <button
                  class="ui-focus flex aspect-square w-full flex-col items-center justify-center gap-1 rounded-2xl border-2 border-dashed border-brand/70 text-sm text-fg hover:border-brand hover:bg-brand/10"
                  @click=${() => void newAlbum()}
                >
                  <span class="text-2xl text-brand" aria-hidden="true">＋</span>
                  ${t("gallery.new_album")}
                </button>
              </li>
            </ul>`
      }
    </div>
  `;
}

/** Photos → Albums: one cover card per album; tap one to see its photos. */
export function albumGridView() {
  return pageView((page) => watch(seenActor, (s) => albumGridBody(page, s.context)));
}

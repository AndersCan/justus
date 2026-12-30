import { watch } from "@mantaq/lit";
import type { Snapshot } from "@mantaq/core";
import { html, nothing } from "lit-html";
import type { AddVideo } from "../add-video/create-add-video";
import { currentAddVideo } from "../add-video/current-add-video";
import { hasEnded, type VideoRow, videoRowsOf } from "../add-video/video-rows";
import { copy, t } from "../copy/copy";
import {
  type AddBatch,
  batchOf,
  photoAdd,
  photoAddActor,
  type PhotoAddContext,
  sourceName,
} from "../machines/photo-add-machine";
import { batchSummary } from "../utils/add-photos";
import { arePhotosAdded, type JoinedProgress, joinProgress } from "../utils/join-progress";
import { addRow } from "./add-row";
import { albumName } from "./album-name";
import { canRetry, refusalLines } from "./originals";
import { keepRowFocus } from "./video-add-changes";
import { isWorthShowing, videoRowItems } from "./video-add-rows";

interface AddProgressOptions {
  /** The albums this page shows. */
  albums: readonly { id: string; name: string }[];
}

/** Everything being added to these albums, photos and videos alike, under the add button. */
export function addProgress(options: AddProgressOptions) {
  const { albums } = options;
  const addVideo = currentAddVideo();
  return watch(photoAddActor, (photoSnapshot) => {
    const photos = firstPhotosOf(photoSnapshot, { albums });
    if (!addVideo) {
      return photos ? progressArea({ photos, videos: [] }) : nothing;
    }
    const ids = albums.map(({ id }) => id);
    return watch(addVideo.actor, (snapshot) => {
      const isReading = snapshot.context.reading.some((id) => ids.includes(id));
      const videos = videoRowsOf(snapshot).filter(
        (row) => ids.includes(row.folderId) && isWorthShowing(row),
      );
      return html`${isReading ? readingLine() : nothing}${
        photos || videos.length > 0 ? progressArea({ photos, videos, addVideo }) : nothing
      }`;
    });
  });
}

interface FirstPhotosOfOptions {
  albums: AddProgressOptions["albums"];
}

/** The batch of the first of these albums that has one. */
function firstPhotosOf(
  snapshot: Snapshot<PhotoAddContext>,
  options: FirstPhotosOfOptions,
): PhotosBeingAdded | undefined {
  for (const album of options.albums) {
    const batch = batchOf(snapshot, album.id);
    if (batch) {
      const current = snapshot.context.batches.find((other) => other.current !== undefined);
      return { batch, album: album.name, goingInto: albumName(current?.folderId) };
    }
  }
  return undefined;
}

interface PhotosBeingAdded {
  batch: AddBatch;
  album: string;
  /** The album photos go into right now. */
  goingInto: string;
}

interface AreaOptions {
  photos: PhotosBeingAdded | undefined;
  videos: VideoRow[];
  addVideo?: AddVideo;
}

function progressArea(options: AreaOptions) {
  const { photos, videos, addVideo } = options;
  const joined = joinProgress({ batch: photos?.batch, videos });
  // While photos go in, their card has the count and the hint.
  const count = photos?.batch.running ? undefined : joined.count;
  function closeVideo(row: VideoRow) {
    addVideo?.dismiss(row.id);
    if (row.state === "added" && arePhotosAdded(photos?.batch)) {
      photoAdd.dismiss(photos?.batch.folderId);
    }
  }
  return html`<div class="my-3 max-w-xl" data-add-progress>
    ${
      count
        ? html`<p class="text-sm font-medium text-fg">${t("gallery.adding", { current: count.current, total: count.total })}</p>
            <p class="mb-2 text-sm text-muted" role="status">
              ${t("gallery.you_can_leave_this_page")}
            </p>`
        : nothing
    }
    <ul class="flex flex-col gap-2" aria-label=${copy("gallery.adding_photos")}>
      ${photos ? photosRow(photos, joined) : nothing}
      ${addVideo ? videoRowItems(videos, { addVideo, closer: joined.closer, close: closeVideo }) : nothing}
    </ul>
  </div>`;
}

function photosRow(photos: PhotosBeingAdded, joined: JoinedProgress) {
  const { batch } = photos;
  const hasFailed = !batch.running && batch.failed.length > 0;
  const canDismiss = hasFailed || joined.closer === "photos";
  const isWaiting = batch.running && batch.current === undefined && batch.done === 0;
  return addRow({
    id: "photos",
    ...(batch.running || hasFailed ? { title: photosTitle(photos, { isWaiting }) } : {}),
    text: photosText(photos, { isWaiting }),
    picture: PHOTO_ICON,
    hasFailed,
    isAlert: hasFailed,
    barName: copy("gallery.adding_photos"),
    isTextStatus: batch.running,
    action: batch.running && !batch.stopped ? stopButton(batch) : undefined,
    more: hasFailed ? failedDetails(batch) : nothing,
    ...(batch.running && !isWaiting ? { progress: { value: batch.done, max: batch.total } } : {}),
    dismiss: canDismiss ? closePhotos : undefined,
    retry:
      hasFailed && canRetry(batch.failed)
        ? { label: copy("error_banner.retry"), press: () => photoAdd.retryFailed(batch.folderId) }
        : undefined,
  });

  function closePhotos() {
    keepRowFocus();
    photoAdd.dismiss(batch.folderId);
  }
}

interface PhotosStateOptions {
  /** Picked, but another album's photos go in first. */
  isWaiting: boolean;
}

function photosTitle(photos: PhotosBeingAdded, options: PhotosStateOptions): string {
  const { batch } = photos;
  return options.isWaiting || !batch.running
    ? copy("add_progress.photos", { count: batch.total })
    : copy("gallery.adding", {
        current: Math.min(batch.done + 1, batch.total),
        total: batch.total,
      });
}

function photosText(photos: PhotosBeingAdded, options: PhotosStateOptions): string {
  const { batch, album } = photos;
  if (!batch.running) {
    return batchSummary(batch, album);
  }
  return options.isWaiting
    ? copy("add_progress.waiting_for_album", { album: photos.goingInto })
    : copy("gallery.you_can_leave_this_page");
}

/** Stops the photos of this album that are still to go in. Same place and classes as the video cancel. */
function stopButton(batch: AddBatch) {
  function stopAdding() {
    keepRowFocus();
    photoAdd.stop(batch.folderId);
  }
  return html`<button
    class="ui-btn-ghost ml-auto min-h-11 shrink-0"
    @click=${stopAdding}
  >
    ${t("add_progress.stop")}
  </button>`;
}

function failedDetails(batch: AddBatch) {
  const names = failedNames(batch);
  const reasons = refusalLines(batch.failed);
  return html`${names ? html`<p class="mt-1 truncate text-sm text-muted">${names}</p>` : nothing}${reasons.map(
    (reason) => html`<p class="mt-1 text-sm text-muted" data-refusal>${reason}</p>`,
  )}`;
}

function failedNames(batch: AddBatch): string {
  return batch.failed
    .map(({ source }) => sourceName(source))
    .filter(Boolean)
    .join(", ");
}

/** Copying long videos out of the phone's picker takes a while, and no row exists yet. */
function readingLine() {
  return html`<p class="my-2 text-sm text-muted" role="status">${t("video_add.reading")}</p>`;
}

/** Draws with the albums whose pick is being read. A phone reads one pick at a time, so the add buttons wait for it. */
export function withReading(draw: (reading: readonly string[]) => unknown): unknown {
  const addVideo = currentAddVideo();
  return addVideo ? watch(addVideo.actor, (snapshot) => draw(snapshot.context.reading)) : draw([]);
}

/** Whether videos of this album are still to come, so the rows stay on the page. */
export function isAddingVideos(folderId: string): boolean {
  const snapshot = currentAddVideo()?.actor.snapshot();
  if (!snapshot) {
    return false;
  }
  const isReading = snapshot.context.reading.includes(folderId);
  return (
    isReading || videoRowsOf(snapshot).some((row) => row.folderId === folderId && !hasEnded(row))
  );
}

const PHOTO_ICON = html`<svg
  width="22"
  height="22"
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="1.8"
  stroke-linecap="round"
  stroke-linejoin="round"
>
  <rect x="3" y="4.5" width="18" height="15" rx="2.5" />
  <circle cx="8.5" cy="10" r="1.6" />
  <path d="m4 17.5 5-4.5 3.5 3 3-2.5 5 4" />
</svg>`;

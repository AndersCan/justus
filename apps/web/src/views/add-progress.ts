import { watch } from "@mantaq/lit";
import { html, nothing } from "lit-html";
import type { AddVideo } from "../add-video/create-add-video";
import { currentAddVideo } from "../add-video/current-add-video";
import { hasEnded, type VideoRow, videoRowsOf } from "../add-video/video-rows";
import { copy, t } from "../copy/copy";
import { type AddBatch, gallery, sourceName } from "../machines/gallery-machine";
import { batchSummary } from "../utils/add-photos";
import { arePhotosAdded, type JoinedProgress, joinProgress } from "../utils/join-progress";
import { addRow } from "./add-row";
import { keepRowFocus } from "./video-add-changes";
import { isWorthShowing, videoRowItems } from "./video-add-rows";

interface AddProgressOptions {
  /** The photos of the last pick, for any album. */
  batch: AddBatch | null;
  /** The albums this page shows. */
  albums: readonly { id: string; name: string }[];
  /** Also show the wait for a pick made before its album is chosen, by the id it is read under. */
  noAlbum?: string;
}

/** Everything being added to these albums, photos and videos alike, under the add button. */
export function addProgress(options: AddProgressOptions) {
  const { batch, albums } = options;
  const album = albums.find(({ id }) => id === batch?.folderId);
  const photos = batch && album ? { batch, album: album.name } : undefined;
  const addVideo = currentAddVideo();
  if (!addVideo) {
    return photos ? progressArea({ photos, videos: [] }) : nothing;
  }
  const ids = albums.map(({ id }) => id);
  const readFor = options.noAlbum === undefined ? ids : [...ids, options.noAlbum];
  return watch(addVideo.actor, (snapshot) => {
    const isReading = snapshot.context.reading.some((id) => readFor.includes(id));
    const videos = videoRowsOf(snapshot).filter(
      (row) => ids.includes(row.folderId) && isWorthShowing(row),
    );
    return html`${isReading ? readingLine() : nothing}${
      photos || videos.length > 0 ? progressArea({ photos, videos, addVideo }) : nothing
    }`;
  });
}

interface PhotosBeingAdded {
  batch: AddBatch;
  album: string;
}

interface AreaOptions {
  photos: PhotosBeingAdded | undefined;
  videos: VideoRow[];
  addVideo?: AddVideo;
}

function progressArea(options: AreaOptions) {
  const { photos, videos, addVideo } = options;
  const joined = joinProgress({ batch: photos?.batch, videos });
  const { count } = joined;
  function closeVideo(row: VideoRow) {
    addVideo?.dismiss(row.id);
    if (row.state === "added" && arePhotosAdded(photos?.batch)) {
      gallery.dismissBatch();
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
  const names = hasFailed ? failedNames(batch) : "";
  const hasTitle = batch.running || hasFailed;
  return addRow({
    id: "photos",
    ...(hasTitle ? { title: copy("add_progress.photos", { count: batch.total }) } : {}),
    text: photosText(photos),
    picture: PHOTO_ICON,
    hasFailed,
    isAlert: hasFailed,
    more: names ? html`<p class="mt-1 truncate text-sm text-muted">${names}</p>` : nothing,
    ...(batch.running ? { progress: { value: batch.done, max: batch.total } } : {}),
    dismiss: canDismiss ? closePhotos : undefined,
    retry: hasFailed
      ? { label: copy("gallery.retry"), press: () => gallery.retryFailed() }
      : undefined,
  });

  function closePhotos() {
    keepRowFocus();
    gallery.dismissBatch();
  }
}

function photosText(photos: PhotosBeingAdded): string {
  const { batch, album } = photos;
  return batch.running ? copy("gallery.adding_photos") : batchSummary(batch, album);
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

/** Only the wait while a pick is read, for a page that shows no rows. */
export function pickReadingLine(folderId: string) {
  return withReading((reading) => (reading.includes(folderId) ? readingLine() : nothing));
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

import type { Snapshot } from "@mantaq/core";
import { watch } from "@mantaq/lit";
import { html, nothing } from "lit-html";
import { repeat } from "lit-html/directives/repeat.js";
import type { AddVideo } from "../add-video/create-add-video";
import { currentAddVideo } from "../add-video/current-add-video";
import { type VideoRow, videoRowsOf } from "../add-video/video-rows";
import { copy, t } from "../copy/copy";
import type { AddVideoContext } from "../machines/video/add-video-machine";
import { inNativeShell } from "./photo-picker";
import { pressFilter } from "./press-filter";
import { highSwitchText, videoStateText } from "./video-add-words";

/** The videos picked for these albums, one row each, under the add button. */
export function videoAddRows(folderIds: readonly string[]) {
  const addVideo = currentAddVideo();
  if (!addVideo) {
    return nothing;
  }
  return watch(addVideo.actor, (snapshot) => {
    const rows = videoRowsOf(snapshot).filter(
      (row) => folderIds.includes(row.folderId) && isWorthShowing(row),
    );
    const reading = readingLine(snapshot, folderIds);
    if (rows.length === 0 && reading === nothing) {
      return nothing;
    }
    const busyCount = rows.filter(isBusy).length;
    const keepOpen =
      busyCount > 0
        ? html`<p class="mb-2 text-sm text-muted">${keepOpenText(busyCount)}</p>`
        : nothing;
    return html`<div class="my-3 max-w-xl">
      ${reading}${keepOpen}
      <ul class="flex flex-col gap-2" aria-label=${copy("video_add.list")}>
        ${rowItems(rows, addVideo)}
      </ul>
    </div>`;
  });
}

/** A phone may stop the app once another one is in front; a browser tab or a computer window keeps going. */
function keepOpenText(count: number): string {
  return inNativeShell()
    ? copy("video_add.stay_on_phone", { n: count })
    : copy("video_add.keep_open", { n: count });
}

/** Long files take seconds to read, and no row exists yet. */
function readingLine(snapshot: Snapshot<AddVideoContext>, folderIds: readonly string[]) {
  return snapshot.context.reading.some((id) => folderIds.includes(id))
    ? html`<p class="mb-2 text-sm text-muted" role="status">${t("video_add.reading")}</p>`
    : nothing;
}

/** Only the wait while picked videos are read, for a page that shows no rows. */
export function videoReadingLine(folderId: string) {
  const addVideo = currentAddVideo();
  return addVideo
    ? watch(addVideo.actor, (snapshot) => readingLine(snapshot, [folderId]))
    : nothing;
}

interface AddVideosButtonOptions {
  press(): void;
  busy?: boolean;
}

/** Phones only: the app's own picker for videos. A browser takes them with the photos. */
export function addVideosButton(options: AddVideosButtonOptions) {
  if (!inNativeShell() || !currentAddVideo()) {
    return nothing;
  }
  return html`<button
    class="ui-btn-ghost min-h-11 shrink-0"
    ?disabled=${options.busy ?? false}
    @click=${() => options.press()}
  >
    ${t("video_add.add_videos")}
  </button>`;
}

function rowItems(rows: VideoRow[], addVideo: AddVideo) {
  const lastAdded = rows.findLast((row) => row.state === "added");
  return repeat(
    rows,
    (row) => row.id,
    (row) => videoRow(row, { addVideo, canDismiss: row.state === "notAdded" || row === lastAdded }),
  );
}

/** The person ended a cancelled video themselves. */
export function isWorthShowing(row: VideoRow): boolean {
  return row.reason !== "cancelled";
}

function hasEnded(row: VideoRow): boolean {
  return row.state === "added" || row.state === "notAdded";
}

/** While photos go in, their own progress already says to keep the app open. */
function isBusy(row: VideoRow): boolean {
  return !hasEnded(row) && row.state !== "waitingForPhotos";
}

function isWaiting(row: VideoRow): boolean {
  return row.state === "waiting" || row.state === "waitingForPhotos";
}

interface RowOptions {
  addVideo: AddVideo;
  /** Every failed video closes by itself; the last added one closes all that were added. */
  canDismiss: boolean;
}

function videoRow(row: VideoRow, options: RowOptions) {
  const { addVideo, canDismiss } = options;
  const ring = row.state === "notAdded" ? "ring-danger/40" : "ring-line";
  const progress = hasEnded(row) || isWaiting(row) ? nothing : progressBar(row);
  const high = row.canChooseHigh ? highSwitch(row, addVideo) : nothing;
  const ended = canDismiss ? endedButtons(row, addVideo) : nothing;
  return html`<li class="rounded-2xl bg-surface p-3 ring-1 ${ring}" data-video-row>
    <div class="flex flex-wrap items-center gap-3">
      ${rowPicture(row)}
      <div class="min-w-0 flex-1 basis-[8ch]">
        <p id=${nameId(row)} class="truncate text-sm font-medium text-fg">${row.name}</p>
        <p class="text-sm text-muted">${videoStateText(row)}</p>
      </div>
      ${row.canCancel ? cancelButton(row, addVideo) : nothing}
    </div>
    ${progress}${high}${ended}
  </li>`;
}

/** The poster once there is one. The place is kept from the start, so nothing moves when it comes. */
function rowPicture(row: VideoRow) {
  const picture =
    row.poster === undefined
      ? CAMERA_ICON
      : html`<img class="size-full object-cover" src=${row.poster} alt="" />`;
  return html`<div
    class="flex size-12 shrink-0 items-center justify-center self-start overflow-hidden rounded-xl bg-subtle text-muted"
    aria-hidden="true"
  >
    ${picture}
  </div>`;
}

const CAMERA_ICON = html`<svg
  width="22"
  height="22"
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="1.8"
  stroke-linecap="round"
  stroke-linejoin="round"
>
  <path d="M5 6h8a2.5 2.5 0 0 1 2.5 2.5v7A2.5 2.5 0 0 1 13 18H5a2.5 2.5 0 0 1-2.5-2.5v-7A2.5 2.5 0 0 1 5 6z" />
  <path d="m15.5 10.5 6-3.5v10l-6-3.5" />
</svg>`;

function nameId(row: VideoRow): string {
  return `video-name-${row.id}`;
}

/** One for all rows: the second tap of a double tap lands on the row that slid up. */
const isNewPress = pressFilter();

function cancelButton(row: VideoRow, addVideo: AddVideo) {
  function cancel(press: MouseEvent) {
    if (isNewPress({ id: row.id, at: Date.now(), x: press.clientX, y: press.clientY })) {
      addVideo.cancel(row.id);
    }
  }
  return html`<button
    class="ui-btn-ghost ml-auto min-h-11 shrink-0"
    aria-label=${copy("video_add.cancel_name", { name: row.name })}
    @click=${cancel}
  >
    ${t("video_add.cancel")}
  </button>`;
}

function endedButtons(row: VideoRow, addVideo: AddVideo) {
  const retry = row.canRetry ? retryButton(row, addVideo) : nothing;
  return html`<div class="mt-2 flex justify-end gap-2">
    <button
      class="ui-btn-ghost min-h-11"
      aria-describedby=${nameId(row)}
      @click=${() => addVideo.dismiss(row.id)}
    >
      ${t("video_add.ok")}
    </button>
    ${retry}
  </div>`;
}

function retryButton(row: VideoRow, addVideo: AddVideo) {
  return html`<button
    class="ui-btn-primary min-h-11"
    aria-label=${copy("video_add.retry_name", { name: row.name })}
    @click=${() => addVideo.retry(row.id)}
  >
    ${t("gallery.retry")}
  </button>`;
}

function progressBar(row: VideoRow) {
  return html`<div
    class="mt-2 h-1.5 overflow-hidden rounded-full bg-subtle"
    role="progressbar"
    aria-label=${copy("video_add.adding_name", { name: row.name })}
    aria-valuemin="0"
    aria-valuemax="100"
    aria-valuenow=${row.percent}
  >
    <div
      class="h-full rounded-full bg-accent transition-all duration-300"
      style="width: ${row.percent}%"
    ></div>
  </div>`;
}

function highSwitch(row: VideoRow, addVideo: AddVideo) {
  const { id, sizes, quality } = row;
  const isHigh = quality === "high";
  const effect = highSwitchText(sizes, { quality });
  return html`<button
    type="button"
    role="switch"
    aria-checked=${isHigh ? "true" : "false"}
    aria-labelledby="video-high-${id}"
    aria-describedby="video-high-size-${id}"
    class="mt-3 flex min-h-11 w-full items-center justify-between gap-4 text-left ${
      isHigh ? "ui-radio-card-checked" : "ui-radio-card"
    }"
    @click=${() => addVideo.chooseQuality({ id, quality: isHigh ? "default" : "high" })}
  >
    <span>
      <span id="video-high-${id}" class="block text-sm font-medium">${t("video_add.high")}</span>
      <span id="video-high-size-${id}" class="block text-sm text-balance text-muted">${effect}</span>
    </span>
    <span aria-hidden="true">${isHigh ? copy("app_lock.on") : copy("app_lock.off")}</span>
  </button>`;
}

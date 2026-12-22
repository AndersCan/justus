import { watch } from "@mantaq/lit";
import { html, nothing } from "lit-html";
import { repeat } from "lit-html/directives/repeat.js";
import type { AddVideo } from "../add-video/create-add-video";
import { currentAddVideo } from "../add-video/current-add-video";
import { type VideoRow, videoRowsOf } from "../add-video/video-rows";
import { copy, t } from "../copy/copy";
import { megabytes, videoStateText } from "./video-add-words";

/** The videos picked for these albums, one row each, under the add button. */
export function videoAddRows(folderIds: readonly string[]) {
  const addVideo = currentAddVideo();
  if (!addVideo) {
    return nothing;
  }
  return watch(addVideo.actor, (snapshot) => {
    const isReading = snapshot.context.reading.some((id) => folderIds.includes(id));
    const rows = videoRowsOf(snapshot).filter(
      (row) => folderIds.includes(row.folderId) && isWorthShowing(row),
    );
    if (rows.length === 0 && !isReading) {
      return nothing;
    }
    return html`<div class="mt-3 max-w-xl">
      ${isReading ? html`<p class="text-sm text-muted" role="status">${t("video_add.reading")}</p>` : nothing}
      <ul class="flex flex-col gap-2" aria-label=${copy("video_add.list")}>
        ${repeat(
          rows,
          (row) => row.id,
          (row) => videoRow(row, addVideo),
        )}
      </ul>
      ${rows.some(hasEnded) ? dismissButton(addVideo) : nothing}
    </div>`;
  });
}

/** The person ended a cancelled video themselves, and an album that was left has no rows. */
export function isWorthShowing(row: VideoRow): boolean {
  return row.reason !== "cancelled" && row.reason !== "addRightLost";
}

function hasEnded(row: VideoRow): boolean {
  return row.state === "added" || row.state === "notAdded";
}

function videoRow(row: VideoRow, addVideo: AddVideo) {
  const isFailed = row.state === "notAdded";
  return html`<li
    data-video-row
    class="rounded-2xl bg-surface p-3 ring-1 ${isFailed ? "ring-danger/40" : "ring-line"}"
  >
    <div class="flex items-center justify-between gap-3">
      <div class="min-w-0">
        <p class="truncate text-sm font-medium text-fg">${row.name}</p>
        <p class="text-sm text-muted">${videoStateText(row)}</p>
      </div>
      ${rowButton(row, addVideo)}
    </div>
    ${hasEnded(row) ? nothing : progressBar(row)}
    ${row.canChooseHigh ? highSwitch(row, addVideo) : nothing}
  </li>`;
}

function rowButton(row: VideoRow, addVideo: AddVideo) {
  if (row.canCancel) {
    return html`<button
      class="ui-btn-ghost min-h-11 shrink-0"
      aria-label=${copy("video_add.cancel_name", { name: row.name })}
      @click=${() => addVideo.cancel(row.id)}
    >
      ${t("video_add.cancel")}
    </button>`;
  }
  if (row.canRetry) {
    return html`<button
      class="ui-btn-primary min-h-11 shrink-0"
      aria-label=${copy("video_add.retry_name", { name: row.name })}
      @click=${() => addVideo.retry(row.id)}
    >
      ${t("gallery.retry")}
    </button>`;
  }
  return nothing;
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
  const { id, sizes } = row;
  if (sizes?.high === undefined) {
    return nothing;
  }
  const isHigh = row.quality === "high";
  return html`<button
    type="button"
    role="switch"
    aria-checked=${isHigh ? "true" : "false"}
    class="mt-3 flex min-h-11 w-full items-center justify-between gap-4 text-left ${
      isHigh ? "ui-radio-card-checked" : "ui-radio-card"
    }"
    @click=${() => addVideo.chooseQuality({ id, quality: isHigh ? "default" : "high" })}
  >
    <span>
      <span class="block text-sm font-medium">${t("video_add.high")}</span>
      <span class="block text-sm text-muted"
        >${t("video_add.sizes", {
          size: megabytes(sizes.default),
          high: megabytes(sizes.high),
        })}</span
      >
    </span>
    <span aria-hidden="true">${isHigh ? copy("app_lock.on") : copy("app_lock.off")}</span>
  </button>`;
}

function dismissButton(addVideo: AddVideo) {
  return html`<button class="ui-btn-ghost mt-2 min-h-11" @click=${() => addVideo.dismissEnded()}>
    ${t("gallery.dismiss")}
  </button>`;
}

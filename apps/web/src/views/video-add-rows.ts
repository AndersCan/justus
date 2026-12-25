import { html, nothing } from "lit-html";
import { repeat } from "lit-html/directives/repeat.js";
import type { AddVideo } from "../add-video/create-add-video";
import { hasEnded, type VideoRow } from "../add-video/video-rows";
import { copy, t } from "../copy/copy";
import { videoSize } from "../utils/video-words";
import type { JoinedProgress } from "../utils/join-progress";
import { addRow } from "./add-row";
import { pressFilter } from "./press-filter";
import { highSwitchText, isLargeCopy, videoStateText } from "./video-add-words";

interface RowOptions {
  addVideo: AddVideo;
  closer: JoinedProgress["closer"];
  /** The person closes this row. The last added one closes all that were added. */
  close(row: VideoRow): void;
}

/** One row per video, in the list of what is being added. */
export function videoRowItems(rows: VideoRow[], options: RowOptions) {
  return repeat(
    rows,
    (row) => row.id,
    (row) => videoRow(row, options),
  );
}

/** The person ended a cancelled video themselves. */
export function isWorthShowing(row: VideoRow): boolean {
  return row.reason !== "cancelled";
}

function videoRow(row: VideoRow, options: RowOptions) {
  const { addVideo, closer } = options;
  const hasFailed = row.state === "notAdded";
  const isCloser = typeof closer === "object" && closer.videoId === row.id;
  const isWaiting = row.state === "waiting" || row.state === "waitingForPhotos";
  const isRunning = !hasEnded(row) && !isWaiting;
  return addRow({
    id: row.id,
    title: row.name,
    text: videoStateText(row),
    picture: rowPicture(row),
    hasFailed,
    ...(isRunning ? { progress: { value: row.percent, max: 100 } } : {}),
    action: row.canCancel ? cancelButton(row, addVideo) : nothing,
    more: [largeNote(row), showsHigh(row) ? highSwitch(row, addVideo) : nothing],
    dismiss: hasFailed || isCloser ? () => options.close(row) : undefined,
    retry: row.canRetry
      ? {
          label: copy("video_add.retry_name", { name: row.name }),
          press: () => addVideo.retry(row.id),
        }
      : undefined,
  });
}

/** The poster once there is one. The place is kept from the start, so nothing moves when it comes. */
function rowPicture(row: VideoRow) {
  return row.poster === undefined
    ? CAMERA_ICON
    : html`<img class="size-full object-cover" src=${row.poster} alt="" />`;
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

function largeNote(row: VideoRow) {
  if (!isLargeCopy(row)) return nothing;
  return html`<p class="mt-3 text-sm text-balance" data-large-video>${t("video_add.large")}</p>`;
}

/** High is shown, but cannot be turned on, where only its size rules it out. */
function showsHigh(row: VideoRow): boolean {
  return row.canChooseHigh || row.highTooLarge !== undefined;
}

function highSwitch(row: VideoRow, addVideo: AddVideo) {
  const { id, sizes, quality, highTooLarge } = row;
  const isHigh = quality === "high";
  const isOff = !row.canChooseHigh;
  // Only the name and "Off" fade when it cannot be turned on: the reason has to stay readable.
  const tone = isOff ? "text-muted opacity-60" : "";
  const card = isHigh ? "ui-radio-card-checked" : "ui-radio-card";
  const state = isHigh ? copy("app_lock.on") : copy("app_lock.off");
  const effect =
    highTooLarge === undefined
      ? highSwitchText(sizes, { quality })
      : copy("video_add.high_too_large", { high: videoSize(highTooLarge) });
  return html`<button
    type="button"
    role="switch"
    aria-checked=${isHigh ? "true" : "false"}
    aria-labelledby="video-high-${id}"
    aria-describedby="video-high-size-${id}"
    ?disabled=${isOff}
    class="mt-3 flex min-h-11 w-full items-center justify-between gap-4 text-left disabled:opacity-100 ${card}"
    @click=${() => addVideo.chooseQuality({ id, quality: isHigh ? "default" : "high" })}
  >
    <span>
      <span id="video-high-${id}" class="block text-sm font-medium ${tone}">${t("video_add.high")}</span>
      <span id="video-high-size-${id}" class="block text-sm text-balance text-muted">${effect}</span>
    </span>
    <span class=${tone} aria-hidden="true">${state}</span>
  </button>`;
}

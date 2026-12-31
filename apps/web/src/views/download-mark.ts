import type { Photo } from "@justus/core";
import { watch } from "@mantaq/lit";
import { html, nothing, type TemplateResult } from "lit-html";
import { copy } from "../copy/copy";
import { downloadProgressActor, shownProgress } from "../machines/download-progress-machine";
import { foldersActor } from "../machines/folders-machine";
import { percentOf } from "../utils/download-card";
import { isHeldHere } from "../utils/video-words";

const MARK =
  "pointer-events-none absolute right-1.5 top-1.5 grid place-items-center rounded-full bg-canvas/70 text-fg group-has-[[data-pick-mark]]:hidden";

/**
 * At the top right of a video's tile while the video is not on this phone: an arrow, or a ring while it comes.
 * A photo has none: its small picture already shows it. A pick mark takes the corner while photos are picked.
 */
export function downloadMark(photo: Photo): unknown {
  if (!isMarked(photo)) return nothing;
  return whileComing(photo, (percent) =>
    percent === undefined
      ? html`<span
          class="${MARK} size-7"
          data-theme="dark"
          data-download-mark="notHere"
          aria-hidden="true"
          >${arrow()}</span
        >`
      : html`<span
          class="${MARK} size-10"
          data-theme="dark"
          data-download-mark="coming"
          aria-hidden="true"
          >${ring(percent)}</span
        >`,
  );
}

/** The tile's `aria-description`: a screen reader reads the tile's name, never the mark in it. */
export function downloadMarkSpoken(photo: Photo): unknown {
  if (!isMarked(photo)) return nothing;
  return whileComing(photo, (percent) =>
    percent === undefined
      ? copy("download.mark_not_here")
      : copy("download.mark_coming", { percent }),
  );
}

/** Draws with the whole percent of a photo or video that comes now; undefined while it does not, or waits for WiFi. */
export function whileComing(photo: Photo, draw: (percent?: number) => unknown): unknown {
  return watch(downloadProgressActor, (snapshot) => {
    const progress = shownProgress(snapshot);
    if (progress?.folderId !== photo.folderId || progress?.photoId !== photo.id) return draw();
    return watch(foldersActor, ({ context }) => {
      const album = context.folders.find(({ id }) => id === photo.folderId);
      if (album?.keepAll?.paused === "mobileData") return draw();
      return draw(percentOf(progress.bytesHere, progress.bytes));
    });
  });
}

/** A video that is not on this phone, while its holders are known to be in the album. */
export function isMarked(photo: Photo): boolean {
  return photo.video !== undefined && !isHeldHere(photo) && photo.holders?.kind === "inAlbum";
}

/** A white ring, filled clockwise to `percent`, with the number in it. */
function ring(percent: number): TemplateResult {
  const offset = 100 - percent;
  return html`<svg class="absolute inset-0 size-full" viewBox="0 0 40 40" aria-hidden="true">
      <circle
        class="opacity-30"
        cx="20"
        cy="20"
        r="16"
        fill="none"
        stroke="currentColor"
        stroke-width="3"
      />
      <circle
        cx="20"
        cy="20"
        r="16"
        fill="none"
        stroke="currentColor"
        stroke-width="3"
        stroke-linecap="round"
        pathLength="100"
        stroke-dasharray="100"
        stroke-dashoffset=${offset}
        transform="rotate(-90 20 20)"
      />
    </svg>
    <span class="relative text-xs tabular-nums">${percent}</span>`;
}

/** A white arrow pointing down. */
function arrow(): TemplateResult {
  return html`<svg
    class="h-4 w-4"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    aria-hidden="true"
    ><path d="M8 3v10M4.5 9.5L8 13l3.5-3.5"
  /></svg>`;
}

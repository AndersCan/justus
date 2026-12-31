import type { FolderSummary, Photo } from "@justus/core";
import { html, nothing, type TemplateResult } from "lit-html";
import { copy, t } from "../copy/copy";
import { folders } from "../machines/folders-machine";
import { type DownloadCard, sizeSoFar } from "../utils/download-card";
import type { LeftOutVideos } from "../utils/left-out-videos";
import { videoLength, videoSize } from "../utils/video-words";
import { progressBar } from "./add-row";
import { inNativeShell } from "./photo-picker";

interface DownloadCardOptions {
  album: Pick<FolderSummary, "id" | "name" | "keepAll">;
  leftOut: LeftOutVideos | undefined;
}

type ComingCard = Extract<DownloadCard, { kind: "video" | "photos" }>;

interface PictureOptions {
  classes: string;
}

interface StatusOptions {
  title: TemplateResult | string;
  under: TemplateResult | typeof nothing;
  action?: TemplateResult | typeof nothing;
}

/**
 * Under an album's title while this phone downloads all of it. No live region: it changes every second. When all else
 * is saved, only the line of the videos left out stands on it: "45 of 45 saved" would contradict it.
 */
export function downloadCardView(
  card: DownloadCard | undefined,
  options: DownloadCardOptions,
): TemplateResult | typeof nothing {
  const { leftOut } = options;
  if (leftOut === undefined) {
    if (card === undefined) return nothing;
    return cardSection(card.kind, { body: cardBody(card, options) });
  }
  const isOnlyLeftOut = card === undefined || (card.kind === "saved" && card.left === 0);
  if (isOnlyLeftOut) {
    return cardSection("leftOut", { body: leftOutLine(leftOut, { ...options, hasSpace: true }) });
  }
  const line = leftOutLine(leftOut, { ...options, hasSpace: card.kind !== "noSpace" });
  return cardSection(card.kind, {
    body: html`${cardBody(card, options)}
      <div class="mt-3 border-t border-line pt-3">${line}</div>`,
  });
}

interface CardSectionOptions {
  body: TemplateResult | typeof nothing;
}

function cardSection(kind: string, options: CardSectionOptions): TemplateResult {
  return html`<section class="ui-card p-3 text-sm tabular-nums" data-download-card=${kind}>
    ${options.body}
  </section>`;
}

interface LeftOutLineOptions extends DownloadCardOptions {
  /** Without it nothing can be fetched now, so the line has no button. */
  hasSpace: boolean;
}

function leftOutLine(leftOut: LeftOutVideos, options: LeftOutLineOptions): TemplateResult {
  const { album, hasSpace } = options;
  return html`<div class="flex flex-wrap items-center gap-3">
    <div class="min-w-0 flex-1 basis-[12ch]">
      <p class="font-medium text-fg [overflow-wrap:anywhere]">
        ${t("download.left_out", { n: leftOut.count })}
      </p>
      ${mutedLine(videoSize(leftOut.bytes))}
    </div>
    ${hasSpace ? leftOutButton(album) : nothing}
  </div>`;
}

function leftOutButton(album: DownloadCardOptions["album"]): TemplateResult {
  return html`<button
    class="ui-btn-ghost"
    type="button"
    data-download-left-out
    @click=${downloadLeftOut(album)}
  >
    ${t("download.get_left_out")}
  </button>`;
}

/** Turns the limit off: the big videos come with the rest, and the other settings stay. */
function downloadLeftOut(album: DownloadCardOptions["album"]): () => void {
  const { keepAll } = album;
  return () =>
    folders.setKeepAll(
      {
        folderId: album.id,
        isOn: true,
        mobileData: keepAll?.mobileData ?? false,
        videosFirst: keepAll?.videosFirst,
      },
      album.name,
    );
}

function cardBody(card: DownloadCard, options: DownloadCardOptions): TemplateResult {
  switch (card.kind) {
    case "video":
    case "photos":
      return comingBody(card);
    case "waitingForWifi":
      return statusBody(spinner(), {
        title: t("download.waiting_for_wifi"),
        under:
          card.left > 0
            ? mutedLine(html`${t("download.left", { n: card.left })} · ${videoSize(card.bytes)}`)
            : nothing,
        action: mobileDataButton(options),
      });
    case "noSpace":
      return statusBody(hollowDot(), {
        title: t("download.no_space"),
        under: card.left > 0 ? mutedLine(t("download.free_up", { n: card.left })) : nothing,
      });
    case "nobodyConnected":
      return statusBody(hollowDot(), {
        title: card.isAlone
          ? t("gallery.nobody_connected_right_now")
          : t("gallery.saved_count", { here: card.saved.here, total: card.saved.total }),
        under: mutedLine(
          t("download.ask_to_open", {
            n: card.left,
            who: card.askName ?? copy("download.someone_who_has_them"),
          }),
        ),
      });
    case "saved":
      return savedBody(card);
  }
}

function savedBody(card: Extract<DownloadCard, { kind: "saved" }>): TemplateResult {
  const title = t("gallery.saved_count", { here: card.saved.here, total: card.saved.total });
  if (card.left > 0) {
    return statusBody(hollowDot(), {
      title,
      under: mutedLine(t("download.left", { n: card.left })),
    });
  }
  // Elsewhere this is no phone.
  const legend = inNativeShell() ? mutedLine(t("join_keep.legend")) : nothing;
  return statusBody(tick(), { title, under: legend });
}

function mobileDataButton(options: DownloadCardOptions): TemplateResult {
  return html`<button
    class="ui-btn-ghost mt-3 w-full"
    type="button"
    @click=${turnOnMobileData(options.album)}
  >
    ${t("keep_all.mobile_data")}
  </button>`;
}

function turnOnMobileData(album: DownloadCardOptions["album"]): () => void {
  const skipsBigVideos = album.keepAll?.skipsBigVideos;
  const videosFirst = album.keepAll?.videosFirst;
  return () =>
    folders.setKeepAll(
      { folderId: album.id, isOn: true, mobileData: true, skipsBigVideos, videosFirst },
      album.name,
    );
}

function comingBody(card: ComingCard): TemplateResult {
  const isVideo = card.kind === "video";
  const length = videoLength(card.photo.video?.durationMs ?? 0);
  const label = isVideo ? copy("download.video", { length }) : copy("gallery.photos");
  const title = isVideo ? t("download.video", { length }) : t("gallery.photos");
  const under = isVideo
    ? sizeSoFar(card.bytesHere, card.bytes)
    : copy("download.photos_of", { here: card.saved.here, total: card.saved.total });
  const speed =
    card.megabytes === undefined
      ? nothing
      : html`<span class="shrink-0 text-fg">${t("gallery.speed", { megabytes: card.megabytes })}</span>`;
  return html`<div class="flex flex-wrap items-center gap-3">
      ${picture(card.photo, { classes: "size-13 rounded-xl" })}
      <div class="min-w-0 flex-1 basis-[12ch]">
        <div class="flex flex-wrap items-baseline justify-between gap-x-2">
          <p class="min-w-0 truncate font-medium text-fg">${title}</p>
          <p class="shrink-0 font-medium text-fg">${t("download.percent", { percent: card.percent })}</p>
        </div>
        ${progressBar(label, { value: card.percent, max: 100 })}
        <div class="mt-2 flex flex-wrap justify-between gap-x-2 text-muted">
          <span class="[overflow-wrap:anywhere]">${under}</span>
          ${speed}
        </div>
      </div>
    </div>
    <div class="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3 text-muted">
      ${nextPictures(card.next)}
      <span class="ml-auto shrink-0 font-medium text-fg">${t("download.left", { n: card.left })}</span>
    </div>`;
}

function nextPictures(next: readonly Photo[]): TemplateResult {
  if (next.length === 0) return html``;
  const pictures: TemplateResult[] = [];
  for (const photo of next.slice(0, 3)) {
    pictures.push(picture(photo, { classes: "size-7 rounded-md" }));
  }
  return html`<span>${t("download.next")}</span>
    <span class="flex gap-1.5">${pictures}</span>`;
}

function picture(photo: Photo, options: PictureOptions): TemplateResult {
  const image =
    photo.thumbUrl === undefined
      ? nothing
      : html`<img class="h-full w-full object-cover" src=${photo.thumbUrl} alt="" />`;
  return html`<div
    class="${options.classes} flex shrink-0 items-center justify-center overflow-hidden bg-subtle"
    aria-hidden="true"
  >
    ${image}
  </div>`;
}

function statusBody(mark: TemplateResult, options: StatusOptions): TemplateResult {
  const { title, under, action = nothing } = options;
  return html`<div class="flex flex-wrap items-center gap-3">
      <span class="flex size-10 shrink-0 items-center justify-center rounded-full bg-subtle" aria-hidden="true"
        >${mark}</span
      >
      <div class="min-w-0 flex-1 basis-[12ch]">
        <p class="font-medium text-fg [overflow-wrap:anywhere]">${title}</p>
        ${under}
      </div>
    </div>
    ${action}`;
}

function mutedLine(content: TemplateResult | string): TemplateResult {
  return html`<p class="mt-0.5 text-muted [overflow-wrap:anywhere]">${content}</p>`;
}

/** Something goes on, in a box of its own size. */
export function spinner(): TemplateResult {
  return html`<span
    class="size-5 animate-spin rounded-full border-2 border-solid border-muted border-t-transparent motion-reduce:animate-none"
  ></span>`;
}

function hollowDot(): TemplateResult {
  return html`<span class="size-3 rounded-full ring-2 ring-muted"></span>`;
}

function tick(): TemplateResult {
  return html`<svg
    class="size-5 text-ok-fg"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2.5"
    stroke-linecap="round"
    stroke-linejoin="round"
  >
    <path d="M5 12l5 5L20 7" />
  </svg>`;
}

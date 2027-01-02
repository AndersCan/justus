import { thisMachine } from "../this-device";
import type { ComputerSaving, FolderSummary, Photo } from "@justus/core";
import { watch } from "@mantaq/lit";
import { html, nothing, type TemplateResult } from "lit-html";
import { copy, t } from "../../copy/copy";
import { foldersActor } from "../../machines/folders-machine";
import { galleryActor } from "../../machines/gallery-machine";
import { savingFileActor } from "../../machines/own-computer/own-computers";
import {
  type SavedCount,
  savedHere,
  savingStage,
} from "../../machines/computer-saving/saving-count";
import {
  type SavingFileContext,
  savingSpeed,
} from "../../machines/computer-saving/saving-file-machine";
import { percentOf } from "../../utils/download-card";
import { speedMegabytes } from "../../utils/speed-words";
import { videoLength } from "../../utils/video-words";
import { progressBar } from "../add-row";
import { CHECK_ICON } from "../own-computers/album-on-computers";
import { progressWords } from "../own-computers/progress-words";

interface BarOptions {
  /** What a screen reader calls the bar. */
  label: string;
  /** The speed in words; undefined while it is not known. */
  speed: TemplateResult | undefined;
}

/** The bar both screens show: how much is saved of all, and the speed. */
export function savingBar(count: SavedCount, options: BarOptions): TemplateResult {
  const { label, speed } = options;
  const words = t("gallery.saved_count", { here: count.saved, total: count.total });
  const speedWords = savingBarSpeed(speed);
  return html`<div class="text-xs tabular-nums" data-saving-bar>
    ${progressBar(label, { value: count.saved, max: count.total })}
    <div class="mt-2 flex flex-wrap justify-between gap-x-2">
      <span class="text-muted">${words}</span>
      ${speedWords}
    </div>
  </div>`;
}

/** The speed at the end of the bar row, or nothing without one. */
function savingBarSpeed(speed: TemplateResult | undefined): TemplateResult | typeof nothing {
  if (speed === undefined) return nothing;
  return html`<span class="shrink-0 text-fg">${speed}</span>`;
}

interface FileOptions {
  photos: readonly Pick<Photo, "id" | "folderId" | "thumbUrl" | "video">[];
  folders: readonly Pick<FolderSummary, "id" | "name">[];
}

/** The photo or video that is saved now, and its album. Nothing while neither is known here. */
export function fileRow(
  context: SavingFileContext,
  options: FileOptions,
): TemplateResult | typeof nothing {
  const { file } = context;
  if (file === undefined) return nothing;
  const photo = options.photos.find((p) => p.id === file.photoId && p.folderId === file.folderId);
  const album = options.folders.find((f) => f.id === file.folderId);
  if (photo === undefined && album === undefined) return nothing;
  const { title, percent } = fileRowWords(photo, file);
  const titleRow = fileRowTitle(title);
  const percentRow = fileRowPercent(percent);
  const albumName = fileRowAlbum(album?.name);
  return html`<div class="flex flex-wrap items-center gap-3" data-saving-file>
    ${fileRowPicture(photo?.thumbUrl)}
    <div class="min-w-0 flex-1 basis-[12ch]">
      <div class="flex flex-wrap items-baseline justify-between gap-x-2">
        ${titleRow}
        ${percentRow}
      </div>
      ${albumName}
    </div>
  </div>`;
}

/** The title of the file row, or nothing for one not listed. */
function fileRowTitle(title: TemplateResult | undefined): TemplateResult | typeof nothing {
  if (title === undefined) return nothing;
  return html`<p class="min-w-0 font-medium text-fg [overflow-wrap:anywhere]">${title}</p>`;
}

/** The percent at the end of the title row, or nothing. */
function fileRowPercent(percent: TemplateResult | undefined): TemplateResult | typeof nothing {
  if (percent === undefined) return nothing;
  return html`<p class="shrink-0 font-medium text-fg">${percent}</p>`;
}

/** The album's name under the title, or nothing while the album is not known. */
function fileRowAlbum(name: string | undefined): TemplateResult | typeof nothing {
  if (name === undefined) return nothing;
  return html`<p class="mt-0.5 text-muted [overflow-wrap:anywhere]">${name}</p>`;
}

/** The title and the percent of the file row; a video has both, a listed photo the title only. */
function fileRowWords(
  photo: FileOptions["photos"][number] | undefined,
  file: NonNullable<SavingFileContext["file"]>,
): { title?: TemplateResult; percent?: TemplateResult } {
  const video = photo?.video;
  if (video !== undefined) {
    return {
      title: t("download.video", { length: videoLength(video.durationMs) }),
      percent: t("download.percent", { percent: percentOf(file.bytesHere, file.bytes) }),
    };
  }
  if (photo !== undefined) return { title: t("deleted_photos.photo") };
  return {};
}

/** The square of the photo: its thumbnail, or empty without one. */
function fileRowPicture(thumbUrl: string | undefined): TemplateResult {
  const image =
    thumbUrl === undefined
      ? nothing
      : html`<img class="h-full w-full object-cover" src=${thumbUrl} alt="" />`;
  return html`<div
    class="flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-subtle"
    aria-hidden="true"
  >
    ${image}
  </div>`;
}

/** What the person can do so that saving goes on. */
export function savingHint(
  saving: Pick<ComputerSaving, "isFull" | "isWaitingForWifi">,
): TemplateResult {
  if (saving.isFull) {
    const here = thisMachine();
    return html`<p class="text-warn-fg">${t("own_computers.is_full", { here })}</p>`;
  }
  if (saving.isWaitingForWifi) {
    return html`<p class="text-warn-fg">${t("download.waiting_for_wifi")}</p>`;
  }
  return html`<p class="text-muted">${t("own_computers.keep_phone_open")}</p>`;
}

/**
 * On somebody's computer: how far it is with their albums; nothing without any. The actors are watched inside, so that
 * only this part is drawn again each second.
 */
export function savingPart(saving: ComputerSaving): TemplateResult | typeof nothing {
  if (saving.albums === 0) return nothing;
  const stage = savingStage(saving);
  if (stage === "done") return savingPartDone(saving);
  // Nothing is said to go on while the phone is away, the disk is full or there is no WiFi.
  const goesOn = saving.isPhoneConnected && !saving.isFull && !saving.isWaitingForWifi;
  const heading = goesOn
    ? html`<h2 class="text-base font-semibold text-fg">${t("own_computers.saving_albums")}</h2>`
    : nothing;
  return html`<section data-computer-saving=${stage}>
    ${heading}
    <div class="mt-2 flex flex-col gap-3 text-sm">${savingPartWatched(saving)}</div>
  </section>`;
}

/** The actors watched one inside the other, so that only the detail is drawn again each second. */
function savingPartWatched(saving: ComputerSaving) {
  return watch(savingFileActor, ({ context: file }) =>
    watch(galleryActor, ({ context: { photos } }) =>
      watch(foldersActor, ({ context: { folders, archived } }) =>
        savingPartDetail(saving, { file, list: { photos, folders: [...folders, ...archived] } }),
      ),
    ),
  );
}

/** Done: one line, in green with a check when the phone is connected and nothing is left out. */
function savingPartDone(saving: ComputerSaving): TemplateResult {
  const words = progressWords(saving, { isOnline: saving.isPhoneConnected });
  const { notKept = 0, albumsOff = 0 } = saving;
  const isAllHere = saving.isPhoneConnected && notKept + albumsOff === 0;
  if (!isAllHere) {
    return html`<section data-computer-saving="done">
      <p class="text-sm text-muted">${words}</p>
    </section>`;
  }
  return html`<section data-computer-saving="done">
    <p class="flex items-center gap-2 text-sm font-medium text-ok-fg">${CHECK_ICON}${words}</p>
  </section>`;
}

interface SavingPartDetailOptions {
  file: SavingFileContext;
  list: FileOptions;
}

/** The bar, the albums left, the file on its way and the hint, as the savings of the albums show them now. */
function savingPartDetail(
  saving: ComputerSaving,
  options: SavingPartDetailOptions,
): TemplateResult {
  const { file, list } = options;
  const bar = savingPartBar(saving, file);
  const left = savingPartLeft(saving);
  const row = saving.isFull || saving.isWaitingForWifi ? nothing : fileRow(file, list);
  return html`${bar}${left}${row}${savingHint(saving)}`;
}

/** The bar of the albums, with the speed when both it and the speed are known; nothing before any photo is known. */
function savingPartBar(
  saving: ComputerSaving,
  file: SavingFileContext,
): TemplateResult | typeof nothing {
  const count = savedHere(saving);
  if (count === undefined) return nothing;
  const bytesPerSecond = savingSpeed(file);
  const megabytes = bytesPerSecond === undefined ? undefined : speedMegabytes(bytesPerSecond);
  const speed = megabytes === undefined ? undefined : t("gallery.speed", { megabytes });
  return savingBar(count, { label: copy("own_computers.saving_albums"), speed });
}

/** The albums still to be given, or nothing when there are none. */
function savingPartLeft(saving: ComputerSaving): TemplateResult | typeof nothing {
  if (saving.albumsLeft <= 0) return nothing;
  const words = t("own_computers.albums_left_here", { n: saving.albumsLeft });
  return html`<p class="text-muted">${words}</p>`;
}

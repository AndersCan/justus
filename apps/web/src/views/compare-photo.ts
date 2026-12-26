import { watch } from "@mantaq/lit";
import { html, nothing, type TemplateResult } from "lit-html";
import type { ComparedFile, ComparedPhoto } from "../compare-photo/load-pair";
import { copy, t } from "../copy/copy";
import {
  comparePhoto,
  comparePhotoActor,
  type ComparePhotoContext,
} from "../machines/compare-photo-machine";
import { onPageChange, pathFor } from "../machines/router-machine";
import { resetPageZoom } from "../utils/page-zoom";
import { videoSize } from "../utils/video-words";
import { inNativeShell } from "./photo-picker";

import "./compare-photo.css";

/** Which version was in view when a finger came down on the photo; it comes back when that finger lifts. */
let shownBeforeHold: { isOriginal: boolean } | undefined;

function startHold(event: PointerEvent) {
  // A second finger zooms: the version from before the hold comes back.
  if (!event.isPrimary) {
    endHold();
    return;
  }
  if (event.button !== 0) return;
  const isOriginal = comparePhotoActor.snapshot().context.isOriginalShown;
  shownBeforeHold = { isOriginal };
  comparePhoto.show(!isOriginal);
}

function endHold() {
  if (!shownBeforeHold) return;
  comparePhoto.show(shownBeforeHold.isOriginal);
  shownBeforeHold = undefined;
}

/** Pull to refresh listens on the whole page; a finger on the photo is not for it. */
function keepTouch(event: Event) {
  event.stopPropagation();
}

function noMenu(event: Event) {
  event.preventDefault();
}

interface PictureOptions {
  alt: string;
  isShown: boolean;
}

function picture(file: ComparedFile, options: PictureOptions) {
  const isHidden = !options.isShown;
  return html`<img
    src=${file.url}
    alt=${options.alt}
    draggable="false"
    aria-hidden=${String(isHidden)}
    ?data-hidden=${isHidden}
  />`;
}

function shapeOf(file: ComparedFile): string {
  const { width, height } = file.size ?? { width: 1, height: 1 };
  return `--photo-shape:${width / height}`;
}

/** This web view cannot draw the original, so there is nothing to switch to. */
function albumCopyAlone(photo: ComparedPhoto) {
  const shape = shapeOf(photo.small);
  const small = picture(photo.small, { alt: copy("compare_photo.album_copy"), isShown: true });
  return html`<div data-compare-stage style=${shape}>${small}</div>
    <p class="text-sm text-fg">${t("compare_photo.can_t_show")}</p>`;
}

interface VersionOptions {
  isOriginalShown: boolean;
}

function stage(photo: ComparedPhoto, options: VersionOptions) {
  const { isOriginalShown } = options;
  const shape = shapeOf(photo.original);
  const small = picture(photo.small, {
    alt: copy("compare_photo.album_copy"),
    isShown: !isOriginalShown,
  });
  const original = picture(photo.original, {
    alt: copy("compare_photo.original"),
    isShown: isOriginalShown,
  });
  return html`<div
      data-compare-stage
      style=${shape}
      @pointerdown=${startHold}
      @pointerup=${endHold}
      @pointercancel=${endHold}
      @pointerleave=${endHold}
      @touchstart=${keepTouch}
      @contextmenu=${noMenu}
    >
      ${small} ${original}
    </div>
    <p class="text-center text-sm text-muted">${t("compare_photo.hold")}</p>
    ${versionSwitch(options)}`;
}

function showOriginal() {
  comparePhoto.show(true);
}

function showAlbumCopy() {
  comparePhoto.show(false);
}

interface VersionButtonOptions {
  isChecked: boolean;
  show: () => void;
}

function versionButton(label: TemplateResult, options: VersionButtonOptions) {
  const { isChecked, show } = options;
  const look = isChecked ? "ui-radio-card-checked" : "ui-radio-card";
  return html`<button
    class=${look}
    type="button"
    role="radio"
    aria-checked=${String(isChecked)}
    @click=${show}
  >
    ${label}
  </button>`;
}

function versionSwitch(options: VersionOptions) {
  const { isOriginalShown } = options;
  const original = versionButton(t("compare_photo.original"), {
    isChecked: isOriginalShown,
    show: showOriginal,
  });
  const albumCopy = versionButton(t("compare_photo.album_copy"), {
    isChecked: !isOriginalShown,
    show: showAlbumCopy,
  });
  return html`<div
    class="grid grid-cols-2 gap-2"
    role="radiogroup"
    aria-label=${copy("compare_photo.compare_photo_quality")}
  >
    ${original} ${albumCopy}
  </div>`;
}

function pixels(file: ComparedFile): string {
  return file.size ? `${file.size.width} × ${file.size.height}` : "";
}

function fileSize(file: ComparedFile): string {
  return videoSize(file.bytes);
}

function fileType(file: ComparedFile): string {
  return file.kind === "other" ? copy("compare_photo.other_type") : file.kind;
}

function hdr(file: ComparedFile): string {
  return file.hasHdr ? copy("compare_photo.yes") : copy("compare_photo.no");
}

interface FactOptions {
  read: (file: ComparedFile) => string;
}

function facts(photo: ComparedPhoto) {
  function row(label: TemplateResult, options: FactOptions) {
    const { read } = options;
    const [original, small] = [read(photo.original), read(photo.small)];
    return html`<tr class="border-t border-line">
      <th class="py-2 pr-3 font-normal text-muted" scope="row">${label}</th>
      <td class="py-2 pr-3">${original}</td>
      <td class="py-2">${small}</td>
    </tr>`;
  }
  const rows = [
    row(t("compare_photo.pixels"), { read: pixels }),
    row(t("compare_photo.file_size"), { read: fileSize }),
    row(t("compare_photo.file_type"), { read: fileType }),
    row(t("compare_photo.hdr"), { read: hdr }),
  ];
  return html`<table class="w-full text-left text-sm text-fg" data-compare-facts>
    <thead>
      <tr>
        <td></td>
        <th class="py-1 font-semibold" scope="col">${t("compare_photo.original")}</th>
        <th class="py-1 font-semibold" scope="col">${t("compare_photo.album_copy")}</th>
      </tr>
    </thead>
    <tbody>
      ${rows}
    </tbody>
  </table>`;
}

function pickFile(event: Event) {
  const input = event.target;
  if (!(input instanceof HTMLInputElement)) return;
  const file = input.files?.[0];
  input.value = "";
  if (file) void comparePhoto.pick(file);
}

function pickOnPhone() {
  void comparePhoto.pick();
}

function pickButton(isLoading: boolean) {
  const label = isLoading
    ? t("compare_photo.getting_the_photo")
    : t("compare_photo.choose_a_photo");
  // The file input is dead in the phone apps, so there the phone's own picker opens.
  if (inNativeShell() || isLoading) {
    return html`<button
      class="ui-btn-primary w-full"
      type="button"
      ?disabled=${isLoading}
      @click=${pickOnPhone}
    >
      ${label}
    </button>`;
  }
  return html`<label class="ui-btn-primary w-full cursor-pointer">
    ${label}
    <input
      class="sr-only"
      type="file"
      accept="image/*"
      @change=${pickFile}
    />
  </label>`;
}

function comparison(context: ComparePhotoContext) {
  const { photo } = context;
  if (!photo) return nothing;
  const pictures = photo.original.size ? stage(photo, context) : albumCopyAlone(photo);
  return html`${pictures} ${facts(photo)}`;
}

function failure() {
  return html`<p class="text-sm text-danger-fg" role="alert">${t("compare_photo.couldn_t_open")}</p>`;
}

/** Settings › Advanced › Compare photo quality: one photo against the smaller copy an album gets. */
export function comparePhotoView() {
  return watch(comparePhotoActor, (snapshot) => {
    const [at] = snapshot.path;
    const problem = at === "couldNotLoadPhoto" ? failure() : nothing;
    const settingsPath = pathFor("settings");
    const picker = pickButton(at === "loadingPhoto");
    return html`<div class="mx-auto max-w-2xl space-y-4">
      <a class="text-sm text-muted hover:text-fg" href=${settingsPath}>${t("help.settings")}</a>
      <h1 class="text-2xl font-semibold tracking-tight text-fg">
        ${t("compare_photo.compare_photo_quality")}
      </h1>
      ${picker} ${problem} ${comparison(snapshot.context)}
    </div>`;
  });
}

/** Lets the photo go, and the zoom with it, once the page is left. For the app's lifetime. */
export function releaseOnLeave() {
  return onPageChange((_page, old) => {
    if (old?.route !== "comparePhoto") return;
    shownBeforeHold = undefined;
    comparePhoto.leave();
    resetPageZoom(window.visualViewport ?? undefined, { doc: document });
  });
}

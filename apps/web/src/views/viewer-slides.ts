import type { Photo } from "@justus/core";
import { html, nothing, type TemplateResult } from "lit-html";
import { repeat } from "lit-html/directives/repeat.js";
import { when } from "lit-html/directives/when.js";
import { photoKey, samePhoto } from "../machines/gallery-machine";
import { isHeldHere, isHolderConnected } from "../utils/video-words";
import type { StepDirection } from "./viewer-drag";
import type { FullPhotoState } from "../machines/photo/full-photo-machine";
import { t } from "../copy/copy";
import { isVideoPhoto, videoPoster } from "./video-player";

/** The open photo or video with the ones beside it, each in its own place, so a finger can pull a neighbour in. */

const SMALL_FILE_BYTES = 2 * 1024 * 1024;

interface Slide {
  photo: Photo;
  /** 0 is the open one. */
  place: StepDirection | 0;
}

/** The photo beside the open one in the grid it was opened from; none at an end. */
export function neighbourOf(photo: Photo, options: NeighbourOptions): Photo | undefined {
  const { sequence, direction } = options;
  const index = sequence.findIndex((other) => samePhoto(other, photo));
  return index === -1 ? undefined : sequence[index + direction];
}

export interface NeighbourOptions {
  sequence: readonly Photo[];
  direction: StepDirection;
}

export interface FullPhotoView {
  drawn: (id: string) => void;
  failed: (id: string) => void;
  /** Draws with the state as it is now, and again when it changes. Only the label redraws: a new viewer body would stop a video. */
  withState: (draw: (state: FullPhotoState) => unknown) => unknown;
}

export interface ViewerSlidesOptions {
  sequence: readonly Photo[];
  /** The player, when the open one is a video. */
  player: TemplateResult | undefined;
  /** The open photo's full copy, when the viewer tracks it. */
  fullPhoto?: FullPhotoView;
}

function slidesAround(photo: Photo, options: ViewerSlidesOptions): Slide[] {
  const { sequence } = options;
  const slides: Slide[] = [{ photo, place: 0 }];
  const before = neighbourOf(photo, { sequence, direction: -1 });
  if (before !== undefined) {
    slides.unshift({ photo: before, place: -1 });
  }
  const after = neighbourOf(photo, { sequence, direction: 1 });
  if (after !== undefined) {
    slides.push({ photo: after, place: 1 });
  }
  return slides;
}

export function viewerSlides(photo: Photo, options: ViewerSlidesOptions): TemplateResult {
  const slides = slidesAround(photo, options);
  // A slide keeps its elements as it moves from beside the picture to its place, so it does not load again.
  return html`<div data-viewer-stage>
    ${repeat(
      slides,
      (slide) => photoKey(slide.photo),
      (slide) => slideView(slide, options),
    )}
  </div>`;
}

function slideView(slide: Slide, options: ViewerSlidesOptions): TemplateResult {
  const { photo, place } = slide;
  const hiddenValue = place === 0 ? nothing : "true";
  const picture = content(photo, { place, ...options });
  return html`<div data-slide=${place} aria-hidden=${hiddenValue}>${picture}</div>`;
}

interface ContentOptions extends ViewerSlidesOptions {
  place: Slide["place"];
}

function content(photo: Photo, options: ContentOptions) {
  const { place, player } = options;
  if (!isVideoPhoto(photo)) {
    return photoLayers(photo, { isOpen: place === 0, fullPhoto: options.fullPhoto });
  }
  return place === 0 ? player : videoPoster(photo);
}

interface PhotoLayersOptions {
  isOpen: boolean;
  /** Undefined when nothing tracks the full copy. */
  fullPhoto: FullPhotoView | undefined;
}

/** The grid's thumbnail lies under the photo until the photo paints. */
function photoLayers(photo: Photo, options: PhotoLayersOptions): TemplateResult {
  const { isOpen, fullPhoto } = options;
  const alt = isOpen ? photo.name : "";
  const isInFull = isOpen || isLoadedAhead(photo);
  const watched = isOpen ? fullPhoto : undefined;
  return html`${photo.original && !photo.thumbUrl ? nameOnly(photo) : thumbnail(photo.thumbUrl)}${when(
    isInFull,
    () => html`<img
      class="relative h-full w-full object-contain"
      src=${photo.url}
      decoding="async"
      alt=${alt}
      referrerpolicy="no-referrer"
      draggable="false"
      ?data-open-photo=${isOpen}
      @load=${watched === undefined ? undefined : (e: Event) => drewFull(e, { id: photoKey(photo), view: watched })}
      @error=${watched === undefined ? undefined : (e: Event) => failedFull(e, { id: photoKey(photo), view: watched })}
    />`,
  )}${watched?.withState((now) => smallCopyLabel(photo, now)) ?? nothing}`;
}

interface OpenPicture {
  id: string;
  view: FullPhotoView;
}

function drewFull(event: Event, { id, view }: OpenPicture): void {
  const image = event.currentTarget;
  if (image instanceof HTMLImageElement) setHidden(image, { isHidden: false });
  view.drawn(id);
}

interface SetHiddenOptions {
  isHidden: boolean;
}

/** The page's own image styles win over `hidden` alone. */
function setHidden(image: HTMLImageElement, options: SetHiddenOptions): void {
  const { isHidden } = options;
  image.hidden = isHidden;
  image.style.display = isHidden ? "none" : "";
}

/** The small copy stays under the label when the full copy fails: the broken image is hidden, not drawn. */
function failedFull(event: Event, { id, view }: OpenPicture): void {
  const image = event.currentTarget;
  if (image instanceof HTMLImageElement) setHidden(image, { isHidden: true });
  view.failed(id);
}

/** Says why the open photo shows its small copy, when it does. Never for a video or a neighbour; for a photo held here only when it cannot be shown. */
function smallCopyLabel(photo: Photo, now: FullPhotoState): TemplateResult | typeof nothing {
  const text = labelText(photo, now);
  if (text === undefined) return nothing;
  return html`<p
    role="status"
    class="pointer-events-none absolute inset-x-0 top-[calc(env(safe-area-inset-top)+4rem)] mx-auto w-max max-w-[90%] rounded-2xl bg-black/70 px-3 py-1 text-center text-sm text-white"
    data-small-copy
  >${text}</p>`;
}

function labelText(photo: Photo, now: FullPhotoState): TemplateResult | undefined {
  if (now === "nobodyHasIt") return t("originals.nobody_has_it");
  if (now === "cannotShow") return cannotShowText(photo);
  if (now === "cannotOpen") return t("originals.cannot_open");
  if (isHeldHere(photo)) return undefined;
  if (now !== "showingSmallCopy" && now !== "requestFailed") return undefined;
  const hasSmallCopy = photo.original === undefined || photo.thumbUrl !== undefined;
  return hasSmallCopy ? smallCopyText(photo, now) : noPictureText(photo, now);
}

/** The list says `cannotShow` only of a photo this phone never can show. Any other may work the next time it is opened. */
function cannotShowText(photo: Photo): TemplateResult {
  return photo.originalState === "cannotShow"
    ? t("originals.cannot_show")
    : t("originals.could_not_show");
}

/** An original without a grid picture: there is no small copy to speak of. */
function noPictureText(photo: Photo, state: FullPhotoState): TemplateResult {
  if (!isHolderConnected(photo)) return t("originals.nobody_has_it");
  return state === "requestFailed" ? t("originals.could_not_get") : t("originals.getting");
}

function smallCopyText(photo: Photo, state: FullPhotoState): TemplateResult {
  // An album that is only looked at gets nothing more.
  if (photo.holders?.kind === "removed") return t("lightbox.small_copy_only");
  if (isHolderConnected(photo)) {
    return state === "requestFailed"
      ? t("lightbox.small_copy_failed")
      : t("lightbox.small_copy_getting");
  }
  const { holders } = photo;
  const known = holders?.kind === "inAlbum" ? [...holders.others, ...holders.quiet] : [];
  const [only] = known;
  if (known.length !== 1 || only.name === "") {
    return t("lightbox.small_copy_waiting");
  }
  return t("lightbox.small_copy_waiting_name", { name: only.name });
}

/**
 * Asking for a photo in full brings it from another phone and keeps it on this one, which only opening it may do.
 * One without a small picture was shared as the camera's own file, which may be too large to hold three of;
 * a small file is not, and without it the finger would pull in black. An original is never loaded ahead.
 */
function isLoadedAhead(photo: Photo): boolean {
  if (photo.original !== undefined) return false;
  return isHeldHere(photo) && (photo.thumbUrl !== undefined || photo.size <= SMALL_FILE_BYTES);
}

/** Under the photo until it paints, where there is no small picture to show. */
function nameOnly({ name }: Photo) {
  return html`<p
    class="absolute inset-0 flex items-center justify-center px-8 text-center text-sm text-white/70 [overflow-wrap:anywhere]"
    data-part="placeholder"
    aria-hidden="true"
  >
    ${name}
  </p>`;
}

function thumbnail(url: string | undefined) {
  if (url === undefined) {
    return nothing;
  }
  return html`<img
    class="absolute inset-0 h-full w-full object-contain"
    data-part="placeholder"
    src=${url}
    alt=""
    aria-hidden="true"
    referrerpolicy="no-referrer"
    draggable="false"
  />`;
}

/** A photo that failed to load while it lay beside the open one is asked for again when it opens. */
export function retryOpenPhoto(root: ParentNode): void {
  const image = root.querySelector<HTMLImageElement>("[data-open-photo]");
  if (image === null) {
    return;
  }
  const hasFailed = image.complete && image.naturalWidth === 0;
  if (hasFailed) {
    image.setAttribute("src", image.getAttribute("src") ?? "");
  }
}

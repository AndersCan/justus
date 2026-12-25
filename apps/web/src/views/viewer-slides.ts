import type { Photo } from "@justus/core";
import { html, nothing, type TemplateResult } from "lit-html";
import { repeat } from "lit-html/directives/repeat.js";
import { when } from "lit-html/directives/when.js";
import { photoKey, samePhoto } from "../machines/gallery-machine";
import { isHeldHere } from "../utils/video-words";
import type { StepDirection } from "./viewer-drag";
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

export interface ViewerSlidesOptions {
  sequence: readonly Photo[];
  /** The player, when the open one is a video. */
  player: TemplateResult | undefined;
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
    return photoLayers(photo, place === 0);
  }
  return place === 0 ? player : videoPoster(photo);
}

/** The grid's thumbnail lies under the photo until the photo paints. */
function photoLayers(photo: Photo, isOpen: boolean): TemplateResult {
  const alt = isOpen ? photo.name : "";
  const isInFull = isOpen || isLoadedAhead(photo);
  return html`${thumbnail(photo.thumbUrl)}${when(
    isInFull,
    () => html`<img
      class="relative h-full w-full object-contain"
      src=${photo.url}
      decoding="async"
      alt=${alt}
      referrerpolicy="no-referrer"
      draggable="false"
      ?data-open-photo=${isOpen}
    />`,
  )}`;
}

/**
 * Asking for a photo in full brings it from another phone and keeps it on this one, which only opening it may do.
 * One without a small picture was shared as the camera's own file, which may be too large to hold three of;
 * a small file is not, and without it the finger would pull in black.
 */
function isLoadedAhead(photo: Photo): boolean {
  return isHeldHere(photo) && (photo.thumbUrl !== undefined || photo.size <= SMALL_FILE_BYTES);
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

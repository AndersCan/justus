import { isRefusingChanges } from "../kid-mode/refusing";
import type { Photo, VideoRecord } from "@justus/core";
import { watch } from "@mantaq/lit";
import { html, nothing, type TemplateResult } from "lit-html";
import { keyed } from "lit-html/directives/keyed.js";
import { ref } from "lit-html/directives/ref.js";
import { iconButton } from "#design/components/icon-button.ts";
import { copy, t } from "../copy/copy";
import type { VideoPlayerContext } from "../machines/video/player-machine";
import { formatFullDate } from "../utils/time";
import type { AlbumOnComputer } from "../machines/own-computer/album-on-computer";
import { slowWords, waitingWords } from "./video-source-words";
import { videoLength, videoSize } from "../utils/video-words";
import type { OpenVideo } from "../video/open-video";
import { hasControls } from "../video/player-focus";

/** A photo record that carries a video. */
export type VideoPhoto = Photo & { video: VideoRecord };

export interface VideoPlayerOptions {
  open: OpenVideo;
  /** Escape was pressed on the player while nothing is full screen. */
  onEscape: () => void;
  isLinuxComputer: boolean;
  /** Draws with how the person's computers stand with the video's album, and again when that changes. */
  watchComputers: (draw: (onComputers: AlbumOnComputer[]) => unknown) => unknown;
}

/** What the player shows over the picture. */
interface PlayerFace {
  state: string;
  context: VideoPlayerContext;
  options: VideoPlayerOptions;
}

const PILL = "rounded-full bg-black/70 px-3 py-1 text-center text-sm text-white";
/** Round ends would cut into the corners of a text of several lines. */
const NOTE = "rounded-2xl bg-black/70 px-3 py-1 text-center text-sm text-white";
const COLUMN =
  "pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 p-4";

const PLAY = "grid h-16 w-16 place-items-center rounded-full bg-black/70 text-white";

const playIcon = html`<svg
  width="28"
  height="28"
  viewBox="0 0 24 24"
  fill="currentColor"
  aria-hidden="true"
>
  <path d="M7 4v16l13-8z" />
</svg>`;

const soundOffIcon = html`<svg
  width="20"
  height="20"
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="2"
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
>
  <path d="M11 5 6 9H2v6h4l5 4zM22 9l-6 6M16 9l6 6" />
</svg>`;

/** As high as the play button, so the message under them stays in place while they take turns. */
const spinner = html`<span class="grid h-16 w-16 place-items-center" aria-hidden="true"
  ><span
    class="inline-block h-8 w-8 animate-spin rounded-full border-3 border-solid border-white border-t-transparent motion-reduce:animate-none"
    data-spinner
  ></span
></span>`;

export function isVideoPhoto(photo: Photo): photo is VideoPhoto {
  return photo.video !== undefined;
}

/** The device's own controls lie in this much of the video's foot: the play time, the scrubber and full screen. */
const CONTROLS_PX = 72;

/** Whether this place is on the device's own controls, where a finger drags the scrubber and not the picture. */
export function isOnVideoControls(target: EventTarget | null, y: number): boolean {
  const hasOwnControls = target instanceof HTMLVideoElement && target.controls;
  return hasOwnControls && y > target.getBoundingClientRect().bottom - CONTROLS_PX;
}

/** The open video in the viewer. */
export function videoPlayer(photo: VideoPhoto, options: VideoPlayerOptions): TemplateResult {
  const { open } = options;
  return placed(html`${keyed(open, videoFrame(photo, options))}`);
}

/** A video beside the open picture: what its player shows before play, with no video element, so nothing is loaded. */
export function videoPoster(photo: VideoPhoto): TemplateResult {
  const poster = html`<div class="relative" style=${frameSize(photo)}>
    ${posterImage(photo)}
    <div class=${COLUMN}>
      <span class=${PLAY}>${playIcon}</span>
      <span class="${PILL} tabular-nums">${videoLength(photo.video.durationMs)}</span>
    </div>
  </div>`;
  return placed(html`${poster}`);
}

/** The place of a video in the viewer, clear of the bars. */
function placed(frame: TemplateResult): TemplateResult {
  return html`<div class="h-full w-full sm:px-16" data-part="player">
    <div class="grid h-full w-full place-items-center" style="container-type:size">${frame}</div>
  </div>`;
}

/** As large as the picture fits, so the rest of the screen is not the video. */
function frameSize(photo: VideoPhoto): string {
  const { width, height } = photo.video;
  return `aspect-ratio:${width}/${height};width:100%;width:min(100cqw, calc(100cqh * ${width} / ${height}))`;
}

function videoFrame(photo: VideoPhoto, options: VideoPlayerOptions): TemplateResult {
  const { open, onEscape } = options;
  function keyPressed(event: KeyboardEvent): void {
    // The arrows seek in the video, so they must not step to another one. Tab passes on.
    if (event.key !== "Tab") {
      event.stopPropagation();
    }
    const isFullScreen = Boolean(document.fullscreenElement);
    if (event.key === "Escape" && !isFullScreen) {
      onEscape();
    }
  }
  function draw(player: ReturnType<OpenVideo["actor"]["snapshot"]>): TemplateResult {
    const face = { state: player.path[0], context: player.context, options };
    return html`${videoElement(photo, face)}${posterPicture(photo, face)}${overPicture(photo, face)}${soundButton(face)}`;
  }
  return html`<div
    class="relative"
    data-video-frame
    style=${frameSize(photo)}
    @keydown=${keyPressed}
  >
    ${watch(open.actor, draw)}
  </div>`;
}

function videoElement(photo: VideoPhoto, face: PlayerFace): TemplateResult {
  const isUsable = hasControls(face.state);
  const poster = photo.thumbUrl ?? nothing;
  const hiddenValue = isUsable ? nothing : "true";
  const tabIndex = isUsable ? "0" : "-1";
  const label = copy("lightbox.video_name", {
    length: videoLength(photo.video.durationMs),
    adder: photo.member.name,
    date: formatFullDate(photo.addedAt),
  });
  return html`<video
    class="block h-full w-full"
    playsinline
    disablepictureinpicture
    controlslist=${isRefusingChanges() ? "nodownload" : nothing}
    preload="none"
    poster=${poster}
    aria-label=${label}
    aria-hidden=${hiddenValue}
    tabindex=${tabIndex}
    ?controls=${isUsable}
    ${ref(face.options.open.joinElement)}
  ></video>`;
}

/** The element keeps its last frame after the end, so the poster is drawn over it. */
function posterPicture(photo: VideoPhoto, face: PlayerFace) {
  return hasControls(face.state) ? nothing : posterImage(photo);
}

function posterImage(photo: VideoPhoto) {
  if (photo.thumbUrl === undefined) {
    return nothing;
  }
  return html`<img
    class="absolute inset-0 h-full w-full object-contain"
    src=${photo.thumbUrl}
    alt=""
    referrerpolicy="no-referrer"
    draggable="false"
  />`;
}

/** Shown while a video that plays is muted: the device hides its own controls until a tap. */
function soundButton(face: PlayerFace) {
  if (!face.context.isSoundOff || !hasControls(face.state)) {
    return nothing;
  }
  const button = iconButton({
    label: copy("lightbox.unmute"),
    icon: soundOffIcon,
    onClick: face.options.open.turnSoundOn,
    // The look of Close.
    variant: "soft",
    tone: "neutral",
    size: "md",
    radius: "full",
  });
  return html`<div class="absolute right-2 top-2">${button}</div>`;
}

function overPicture(photo: VideoPhoto, face: PlayerFace): TemplateResult {
  return html`<div class=${COLUMN}>
    ${playOrSpinner(photo, face)}
    <div role="status">${messageOf(photo, face)}</div>
  </div>`;
}

function playOrSpinner(photo: VideoPhoto, face: PlayerFace) {
  if (canPressPlay(face)) {
    return playButton(photo, face);
  }
  const isWaiting = face.state === "fetchingVideo" || face.state === "holderDropped";
  return isWaiting ? spinner : nothing;
}

/** Play is offered at the start, after making room, and again after a failed fetch when a phone with the video seems connected. */
function canPressPlay(face: PlayerFace): boolean {
  const isStopped = face.state === "poster" || face.state === "noSpace";
  return isStopped || (face.state === "holderDropped" && hasSource(face));
}

/** This phone or a connected one has the whole video. */
function hasSource(face: PlayerFace): boolean {
  return face.context.held || face.context.holderConnected;
}

/** The video should come, but does not or hardly does. Each new try looks the same, so the message stands still. */
function isSlowToCome(face: PlayerFace): boolean {
  const isWaiting = face.state === "fetchingVideo" || face.state === "holderDropped";
  return isWaiting && face.context.isSlow && hasSource(face);
}

function playButton(photo: VideoPhoto, face: PlayerFace): TemplateResult {
  const length = videoLength(photo.video.durationMs);
  const size = videoSize(photo.size);
  // While it waits, the message takes this line: a wide video on a phone has no room for both above the controls.
  const isAtStart = face.state === "poster";
  // A video on this phone plays without a download.
  const { held } = face.context;
  const shown = held ? length : copy("lightbox.video_uses_data", { length, size });
  const label = held
    ? copy("lightbox.play_video", { length, size })
    : copy("lightbox.play_video_data", { length, size });
  const underButton = isAtStart
    ? html`<span class="${PILL} tabular-nums" aria-hidden="true">${shown}</span>`
    : nothing;
  return html`<button
      class="${PLAY} pointer-events-auto focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-white"
      data-play-video
      aria-label=${label}
      @click=${face.options.open.play}
    >
      ${playIcon}
    </button>
    ${underButton}`;
}

/** One live region for every state, so a new message is read out. */
function messageOf(photo: VideoPhoto, face: PlayerFace) {
  const { watchComputers } = face.options;
  if (isSlowToCome(face)) {
    const words = watchComputers((onComputers) => slowWords(photo, { onComputers }));
    return html`<p class=${NOTE}>${words}</p>`;
  }
  if (face.state === "fetchingVideo") {
    return html`<span class="sr-only">${t("lightbox.video_loading")}</span>`;
  }
  if (face.state === "holderDropped") {
    const words = watchComputers((onComputers) => waitingWords(photo, { onComputers }));
    return html`<p class=${NOTE}>${words}</p>`;
  }
  if (face.state === "nobodyHasIt") {
    return html`<p class=${NOTE}>${t("lightbox.video_nobody")}</p>`;
  }
  if (face.state === "noSpace") {
    return html`<p class=${NOTE}>${t("lightbox.video_no_space")}</p>`;
  }
  if (face.state === "cannotPlay") {
    return html`<p class=${NOTE}>${whyItCannotPlay(face)}</p>`;
  }
  return nothing;
}

function whyItCannotPlay(face: PlayerFace): TemplateResult {
  if (face.context.reason === "updateApp") {
    return t("lightbox.video_update");
  }
  if (face.options.isLinuxComputer) {
    return t("lightbox.video_linux");
  }
  return t("lightbox.video_cannot_play");
}

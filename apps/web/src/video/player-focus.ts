import type { VideoPlayer } from "./video-element";

/** The states in which the device's own controls are on the video. */
const WITH_CONTROLS = new Set(["fetchingVideo", "playing", "paused", "holderDropped"]);

export interface WatchFocusOptions {
  video: HTMLVideoElement;
  actor: VideoPlayer;
}

/** Whether the video shows the device's own controls in this state. */
export function hasControls(state: string): boolean {
  return WITH_CONTROLS.has(state);
}

/** Moves focus off a video that loses its controls, so a keyboard user is never left on nothing. Returns the stop. */
export function keepFocusInViewer(options: WatchFocusOptions): () => void {
  const { video, actor } = options;
  return actor.on("change", {
    fn: (player) => {
      const isFocused = video.ownerDocument.activeElement === video;
      if (isFocused && !hasControls(player.path[0])) {
        // The view draws the play button in the same change.
        queueMicrotask(() => focusPlayOrClose(video));
      }
    },
  });
}

/** After a press the play button is gone: focus goes to the video, or to Close when it cannot start. */
export function focusAfterPress(options: WatchFocusOptions): void {
  if (hasControls(options.actor.snapshot().path[0])) {
    options.video.focus();
    return;
  }
  focusPlayOrClose(options.video);
}

function focusPlayOrClose(video: HTMLVideoElement): void {
  const playButton = video.parentElement?.querySelector<HTMLElement>("[data-play-video]");
  const target = playButton ?? closeButton(video.ownerDocument);
  target?.focus();
}

/** Close is the last button of the viewer's top row; previous and next come before it when a video is open. */
export function closeButton(viewer: ParentNode): HTMLElement | undefined {
  return [...viewer.querySelectorAll<HTMLElement>("[data-part=top] button")].at(-1);
}

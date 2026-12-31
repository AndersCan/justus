import type { Photo } from "@justus/core";
import { watch } from "@mantaq/lit";
import { html, nothing } from "lit-html";
import { gateway } from "../gateway";
import { copy } from "../copy/copy";
import { downloadProgressActor, shownProgress } from "../machines/download-progress-machine";
import { foldersActor } from "../machines/folders-machine";
import { isHolderConnected } from "../utils/video-words";
import { isOnMobileData } from "../network/this-network";
import { isKidMode } from "../kid-mode/kid-mode";
import { isMarked } from "./download-mark";
import { inNativeShell } from "./photo-picker";
import { toast } from "./toast";

const FIRST_BUTTON =
  "absolute right-0 top-0 size-11 bg-transparent group-has-[[data-pick-mark]]:hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 focus-visible:ring-inset";

/**
 * Over the arrow of a video's tile, in an album that this phone downloads in full: a tap puts that video first. It
 * stands beside the tile, as a button in a button is lost to a screen reader. Without Download all, and in Kid mode,
 * there is none: a tap there opens the video.
 */
export function downloadFirstButton(photo: Photo): unknown {
  if (!isMarked(photo) || isKidMode()) return nothing;
  return watch(foldersActor, () => {
    const keepAll = keepAllOf(photo);
    if (keepAll === undefined) return nothing;
    return watch(downloadProgressActor, (snapshot) => {
      const progress = shownProgress(snapshot);
      const comesNow = progress?.folderId === photo.folderId && progress?.photoId === photo.id;
      if (comesNow && keepAll.paused !== "mobileData") return nothing;
      return firstButton(photo);
    });
  });
}

/** Puts the video first and says so, or what it waits for. */
export async function downloadFirst(photo: Photo): Promise<void> {
  if (photo.folderId === undefined) return;
  const [error] = await gateway.downloadFirst({ folderId: photo.folderId, photoId: photo.id });
  if (error) {
    toast(copy("download.not_first"));
    return;
  }
  toast(answerTo(photo));
}

function firstButton(photo: Photo) {
  return html`<button
    class=${FIRST_BUTTON}
    type="button"
    data-download-first
    aria-label=${copy("download.first_name", { name: photo.name })}
    @click=${firstClick(photo)}
  ></button>`;
}

function firstClick(photo: Photo): (event: Event) => void {
  return (event) => {
    event.stopPropagation();
    void downloadFirst(photo);
  };
}

function answerTo(photo: Photo): string {
  if (!isHolderConnected(photo)) return copy("download.first_when_connected");
  if (keepAllOf(photo)?.paused === "noSpace") return copy("download.first_with_space");
  if (waitsForWifi(photo)) return copy("download.first_on_wifi");
  return copy("download.first");
}

function waitsForWifi(photo: Photo): boolean {
  if (!inNativeShell() || !isOnMobileData()) return false;
  return keepAllOf(photo)?.mobileData !== true;
}

function keepAllOf(photo: Photo) {
  return foldersActor.snapshot().context.folders.find(({ id }) => id === photo.folderId)?.keepAll;
}

import type { OwnComputer } from "@justus/core";
import { watch } from "@mantaq/lit";
import { html, type TemplateResult } from "lit-html";
import { t } from "../../copy/copy";
import { sendingSpeed } from "../../machines/computer-saving/computers-watch-machine";
import {
  type PhotosOptions,
  savedThere,
  savesOf,
} from "../../machines/computer-saving/saving-count";
import { computersWatchActor } from "../../machines/own-computer/own-computers";
import { speedMegabytes } from "../../utils/speed-words";
import { savingBar } from "./saving-part";

/** Whether a connected computer is known to lack something. */
export function isSending(computer: OwnComputer, options: PhotosOptions): boolean {
  const { photosLeft, albumsLeft } = savesOf(computer, options) ?? { photosLeft: 0, albumsLeft: 0 };
  return computer.isOnline && photosLeft + albumsLeft > 0;
}

/** How much a connected computer has while photos are left, and how fast this phone sends to it. Others can send to it too. */
export function sendingBar(
  computer: OwnComputer,
  options: PhotosOptions,
): TemplateResult | undefined {
  const { identity, name, isOnline } = computer;
  const saves = savesOf(computer, options);
  const count = savedThere(computer, { photos: options.photos ?? [], saves });
  if (!isOnline || count === undefined) return undefined;
  const bar = watch(computersWatchActor, ({ context }) => {
    const megabytes = speedMegabytes(sendingSpeed(context, { identity }) ?? 0);
    const speed = megabytes && t("peers.sending", { speed: megabytes });
    return savingBar(count, { label: name, speed: speed || undefined });
  });
  return html`${bar}`;
}

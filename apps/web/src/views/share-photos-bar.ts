/** Picking photos to share or save: the bar under the album, the mark on a picked tile, and what is said when it ends. */
import { html, nothing, type TemplateResult } from "lit-html";
import { ref } from "lit-html/directives/ref.js";
import {
  type FolderSummary,
  type Photo,
  SAVE_NO_SPACE,
  SAVE_NOT_ALLOWED,
  SAVE_WRONG_TYPE,
} from "@justus/core";
import { copy, t } from "../copy/copy";
import { aimsFor, canPick, pickOf, sharePhotos } from "../machines/share-photos/share-photos";
import {
  type Aim,
  type Failure,
  isSamePick,
  type PickedPhoto,
  type ShareTally,
} from "../machines/share-photos/share-photos-machine";
import { isStoreApp } from "../utils/is-store-app";
import { closeButton } from "../video/player-focus";
import { copyDetailsAction } from "./error-details";
import { toast } from "./toast";

/** What {@link sharePhotosActor} is doing, as the views need it. */
export interface SharingNow {
  step: "notSharing" | "pickingPhotos" | "preparingFiles";
  folderId: string;
  /** What that album holds. */
  kind: FolderSummary["kind"];
  /** The person is not in that album any more. */
  isLeft?: boolean;
  /** The Admin turned Sharing off for this person in that album. */
  isSharingOff?: boolean | undefined;
  photos: readonly PickedPhoto[];
  /** Photos that are files already, or could not be. */
  tried: number;
}

/** A count says nothing about one photo or video. */
function preparingText(sharing: SharingNow) {
  if (sharing.photos.length === 1) return t("share_photos.preparing_one");
  return t("share_photos.preparing", { tried: sharing.tried, count: sharing.photos.length });
}

interface SendButtonOptions {
  isDisabled: boolean;
  /** The last button of the bar is the filled one. */
  isLast: boolean;
}

function sendButton(aim: Aim, options: SendButtonOptions): TemplateResult {
  const { isDisabled, isLast } = options;
  const look = isLast ? "ui-btn-primary" : "ui-btn-ghost";
  const label = aim === "save" ? t("share_photos.save") : t("share_photos.share");
  function send() {
    sharePhotos.sendPicked(aim);
  }
  return html`<button class=${look} type="button" ?disabled=${isDisabled} @click=${send}>
    ${label}
  </button>`;
}

/**
 * The bar fixed to the bottom of the album page, above the tab bar and the phone's own edge:
 * - notSharing -> nothing
 * - pickingPhotos -> how many are picked, Cancel, and Save and Share where there is one (disabled at 0)
 * - preparingFiles -> how many of the picked are tried so far when there are more than one, and Cancel
 * The count is in a `role="status"` line.
 */
export function pickBar(sharing: SharingNow): TemplateResult | typeof nothing {
  if (sharing.step === "notSharing") return nothing;
  const count = sharing.photos.length;
  const picking = sharing.step === "pickingPhotos";
  const status = picking ? t("share_photos.picked", { count }) : preparingText(sharing);
  const noneLeft = count === 0;
  const aims = picking ? aimsFor(sharing.kind) : [];
  const buttons = aims.map((aim) =>
    sendButton(aim, { isDisabled: noneLeft, isLast: aim === aims.at(-1) }),
  );
  return html`<div
    class="fixed inset-x-0 bottom-[calc(3.5rem+min(env(safe-area-inset-bottom),3.5rem))] z-20 flex items-center justify-between gap-3 border-t border-line bg-surface pl-[calc(1rem+env(safe-area-inset-left))] pr-[calc(1rem+env(safe-area-inset-right))] py-3 md:bottom-0 md:pb-[calc(0.75rem+min(env(safe-area-inset-bottom),3.5rem))]"
    data-share-bar
    ${ref(roomUnderToasts)}
  >
    <p class="min-w-0 truncate text-sm font-medium" role="status">${status}</p>
    <div class="flex shrink-0 gap-2">
      <button class="ui-btn-ghost" type="button" @click=${sendCancel}>
        ${t("share_photos.cancel")}
      </button>
      ${buttons}
    </div>
  </div>`;
}

/**
 * What an open photo shows over its name and buttons while its file takes long: the words and the Cancel of
 * {@link pickBar}. Undefined: nothing. The empty status line is there already, or a screen reader would miss
 * the first words in it.
 */
export function viewerBar(sharing: SharingNow | undefined): TemplateResult {
  const cancelButton = html`<button
    class="ui-btn-ghost pointer-events-auto shrink-0"
    type="button"
    @click=${sendCancel}
    ${ref(focusInViewer)}
  >
    ${t("share_photos.cancel")}
  </button>`;
  return html`<div
    class="pointer-events-none absolute inset-0 flex items-center justify-between gap-3"
    data-viewer-share
  >
    <p class="min-w-0 truncate text-sm font-medium" role="status">
      ${sharing ? preparingText(sharing) : nothing}
    </p>
    ${sharing ? cancelButton : nothing}
  </div>`;
}

/** The button that had focus when Cancel came over it. */
let focusedBefore: HTMLElement | undefined;

/** Cancel takes the focus from the button it covers, and gives it back; Close gets it when that button is gone. */
function focusInViewer(button: Element | undefined): void {
  const { activeElement } = document;
  if (button instanceof HTMLElement) {
    if (!(activeElement instanceof HTMLElement)) return;
    if (activeElement.closest("[data-part=info]") === null) return;
    focusedBefore = activeElement;
    // lit hands over the button before it is in the page.
    queueMicrotask(() => button.focus());
    return;
  }
  const back = focusedBefore;
  focusedBefore = undefined;
  if (back === undefined) return;
  queueMicrotask(() => {
    if (document.activeElement !== document.body) return;
    (back.isConnected ? back : closeButton(document))?.focus();
  });
}

let barSize: ResizeObserver | undefined;

/** Keeps the bar's height in `--share-bar`, which the toasts stand above. No bar: no room. */
function roomUnderToasts(bar: Element | undefined): void {
  const root = document.documentElement.style;
  barSize?.disconnect();
  barSize = undefined;
  if (!(bar instanceof HTMLElement)) {
    root.removeProperty("--share-bar");
    return;
  }
  barSize = new ResizeObserver(() => root.setProperty("--share-bar", `${bar.offsetHeight}px`));
  barSize.observe(bar);
}

function sendCancel() {
  sharePhotos.cancel();
}

/**
 * What a tap on a tile does now:
 * - "open": it opens the photo, as always. When notSharing, or sharing from another album than the photo's
 * - "locked": it does nothing. When the photo may not leave the album, or the files are being prepared
 * - "putBack": the photo is picked, and a tap takes it out
 * - "pick": a tap picks it
 */
export type TileTap = "open" | "locked" | "putBack" | "pick";

function isPickedIn(photo: Photo, sharing: SharingNow): boolean {
  return sharing.photos.some((picked) => isSamePick(picked, pickOf(photo)));
}

export function tileTap(photo: Photo, options: { sharing: SharingNow }): TileTap {
  const { sharing } = options;
  if (sharing.step === "notSharing" || sharing.folderId !== photo.folderId) return "open";
  if (sharing.step === "preparingFiles" || !canPick(photo, sharing)) return "locked";
  return isPickedIn(photo, sharing) ? "putBack" : "pick";
}

/**
 * Whether the tile is a pressed button, for `aria-pressed`:
 * - one that can be picked, while photos of its album are picked or prepared -> "true" when picked, else "false"
 * - any other tile -> nothing, so it is a plain button that opens the photo
 */
export function isPicked(
  photo: Photo,
  options: { sharing: SharingNow },
): "true" | "false" | typeof nothing {
  const { sharing } = options;
  if (sharing.step === "notSharing" || sharing.folderId !== photo.folderId) return nothing;
  if (!canPick(photo, sharing)) return nothing;
  return isPickedIn(photo, sharing) ? "true" : "false";
}

/**
 * The mark over a tile while photos are picked. It never takes a tap (`pointer-events-none`):
 * - not sharing from the photo's album -> nothing
 * - a photo that may not leave the album -> the tile is dimmed
 * - picked -> a filled check in the corner; {@link isPicked} tells a screen reader
 * - not picked -> an empty ring in the corner, dark inside so it shows on a bright photo too
 */
export function pickMark(
  photo: Photo,
  options: { sharing: SharingNow },
): TemplateResult | typeof nothing {
  const { sharing } = options;
  if (sharing.step === "notSharing" || sharing.folderId !== photo.folderId) return nothing;
  if (!canPick(photo, sharing)) {
    return html`<span
      class="pointer-events-none absolute inset-0 bg-canvas/60"
      data-pick-mark="dimmed"
    ></span>`;
  }
  if (isPickedIn(photo, sharing)) {
    return html`<span
      class="pointer-events-none absolute right-1.5 top-1.5 grid h-6 w-6 place-items-center rounded-full bg-accent text-on-fill"
      data-pick-mark="picked"
      ><svg
        class="h-4 w-4"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        aria-hidden="true"
        ><path d="M3.5 8.5l3 3 6-7"
      /></svg
    ></span>`;
  }
  return html`<span
    class="pointer-events-none absolute right-1.5 top-1.5 h-6 w-6 rounded-full border-2 border-on-fill bg-black/40"
    data-pick-mark="ring"
  ></span>`;
}

/** No connected phone has the photo. */
export const NOT_HERE = "justus.photos/original-not-here";
const DAMAGED = "justus.photos/original-damaged";
const PHONE_FULL = "justus.photos/video-no-space";

interface ReasonOptions {
  count: number;
}

/** Why `count` photos are not files, in words. Undefined for a reason that tells the person nothing. */
function reasonText(code: string, options: ReasonOptions): string | undefined {
  const { count } = options;
  if (code === NOT_HERE) return copy("share_photos.nobody_has", { count });
  if (code === DAMAGED) return copy("share_photos.damaged", { count });
  if (code === PHONE_FULL) return copy("share_photos.no_space");
  return undefined;
}

/** How many were left out for each reason. */
function leftOutTexts(failures: readonly Failure[]): string[] {
  const codes = [...new Set(failures.map(({ code }) => code))];
  return codes.flatMap((code) => {
    const count = failures.filter((failure) => failure.code === code).length;
    const reason = reasonText(code, { count });
    return [copy("share_photos.left_out", { count }), ...(reason === undefined ? [] : [reason])];
  });
}

function lastErrorText(code: string): string | undefined {
  if (code === SAVE_NOT_ALLOWED) return copy("share_photos.not_allowed");
  if (code === SAVE_WRONG_TYPE) return copy("share_photos.wrong_type");
  // A phone and a computer each have a code of their own for it.
  return [SAVE_NO_SPACE, PHONE_FULL].includes(code) ? copy("share_photos.no_space") : undefined;
}

/** Files that Photos has no place for. */
function refusedTexts(count: number): string[] {
  if (count === 0) return [];
  return [copy("share_photos.left_out", { count }), copy("share_photos.wrong_type")];
}

/** Why nothing was shared or saved. More than one reason: how many each. */
function whyNothingSent(tally: ShareTally): string | undefined {
  const { failures, lastError } = tally;
  if (lastError !== undefined) return lastErrorText(lastError.code);
  const codes = new Set(failures.map(({ code }) => code));
  if (codes.size > 1) return leftOutTexts(failures).join(" ");
  const [code = ""] = codes;
  return reasonText(code, { count: failures.length });
}

function nothingSentText(tally: ShareTally): string {
  const isSave = tally.aim === "save";
  const why = whyNothingSent(tally);
  if (why === undefined)
    return isSave ? copy("share_photos.not_saved") : copy("share_photos.not_shared");
  const lead = isSave ? copy("share_photos.could_not_save") : copy("share_photos.could_not_share");
  return `${lead} ${why}`;
}

function savedText(count: number): string {
  return isStoreApp()
    ? copy("share_photos.saved", { count })
    : copy("share_photos.saved_computer", { count });
}

/**
 * Says how it ended, in one toast:
 * - shared, and none left out -> nothing: the sheet itself is the answer
 * - some shared or saved -> how many were saved, then how many were left out and why, those Photos cannot hold too
 * - none -> that, and why, or to try again
 * Anything left out brings {@link copyDetailsAction}, on `lastError`, else on the first failure.
 */
export function sayHowSharingEnded(tally: ShareTally): void {
  const { aim, sent, failures, refused = 0, lastError } = tally;
  const saved = aim === "save" && sent > 0 ? [savedText(sent)] : [];
  const lines =
    sent > 0
      ? [...saved, ...leftOutTexts(failures), ...refusedTexts(refused)]
      : [nothingSentText(tally)];
  if (lines.length === 0) return;
  const raw = lastError ?? failures[0];
  toast(lines.join(" "), raw === undefined ? {} : { action: copyDetailsAction(raw.message) });
}

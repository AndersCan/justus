/** Picking photos to share: the bar under the album, the mark on a picked tile, and what is said when it ends. */
import { html, nothing, type TemplateResult } from "lit-html";
import { ref } from "lit-html/directives/ref.js";
import type { Photo } from "@justus/core";
import { copy, t } from "../copy/copy";
import { canShareOut, sharePhotos } from "../machines/share-photos/share-photos";
import type { ShareTally } from "../machines/share-photos/share-photos-machine";
import { copyDetailsAction } from "./error-details";
import { toast } from "./toast";

/** What {@link sharePhotosActor} is doing, as the views need it. */
export interface SharingNow {
  step: "notSharing" | "pickingPhotos" | "preparingFiles";
  folderId: string;
  ids: readonly string[];
  /** Photos that are files already, or could not be. */
  tried: number;
}

/**
 * The bar fixed to the bottom of the album page, above the tab bar and the phone's own edge:
 * - notSharing -> nothing
 * - pickingPhotos -> how many are picked, a Share button (disabled at 0) and a Cancel button
 * - preparingFiles -> how many of the picked are tried so far, a Cancel button, no Share button
 * The count is in a `role="status"` line. Buttons send {@link sharePhotos} `sharePicked` and `cancel`.
 */
export function pickBar(sharing: SharingNow): TemplateResult | typeof nothing {
  if (sharing.step === "notSharing") return nothing;
  const count = sharing.ids.length;
  const picking = sharing.step === "pickingPhotos";
  const status = picking
    ? t("share_photos.picked", { count })
    : t("share_photos.preparing", { tried: sharing.tried, count });
  const noneLeft = count === 0;
  const share = picking
    ? html`<button
        class="ui-btn-primary"
        type="button"
        ?disabled=${noneLeft}
        @click=${sendShare}
      >
        ${t("share_photos.share")}
      </button>`
    : nothing;
  return html`<div
    class="fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-20 flex items-center justify-between gap-3 border-t border-line bg-surface px-4 py-3 md:bottom-0"
    data-share-bar
    ${ref(roomUnderToasts)}
  >
    <p class="min-w-0 truncate text-sm font-medium" role="status">${status}</p>
    <div class="flex shrink-0 gap-2">
      <button class="ui-btn-ghost" type="button" @click=${sendCancel}>
        ${t("share_photos.cancel")}
      </button>
      ${share}
    </div>
  </div>`;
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

function sendShare() {
  sharePhotos.sharePicked();
}

function sendCancel() {
  sharePhotos.cancel();
}

/**
 * What a tap on a tile does now:
 * - "open": it opens the photo, as always. When notSharing, or sharing from another album than the photo's
 * - "locked": it does nothing. When the photo is not this person's own, or the files are being prepared
 * - "putBack": the photo is picked, and a tap takes it out
 * - "pick": a tap picks it
 */
export type TileTap = "open" | "locked" | "putBack" | "pick";

export function tileTap(photo: Photo, options: { sharing: SharingNow }): TileTap {
  const { sharing } = options;
  if (sharing.step === "notSharing" || sharing.folderId !== photo.folderId) return "open";
  if (sharing.step === "preparingFiles" || !canShareOut(photo)) return "locked";
  return sharing.ids.includes(photo.id) ? "putBack" : "pick";
}

/**
 * Whether the tile is a pressed button, for `aria-pressed`:
 * - own, while photos of its album are picked or prepared -> "true" when picked, else "false"
 * - any other tile -> nothing, so it is a plain button that opens the photo
 */
export function isPicked(
  photo: Photo,
  options: { sharing: SharingNow },
): "true" | "false" | typeof nothing {
  const { sharing } = options;
  if (sharing.step === "notSharing" || sharing.folderId !== photo.folderId) return nothing;
  if (!canShareOut(photo)) return nothing;
  return sharing.ids.includes(photo.id) ? "true" : "false";
}

/**
 * The mark over a tile while photos are picked. It never takes a tap (`pointer-events-none`):
 * - not sharing from the photo's album -> nothing
 * - somebody else's photo -> the tile is dimmed
 * - own, picked -> a filled check in the corner; {@link isPicked} tells a screen reader
 * - own, not picked -> an empty ring in the corner
 */
export function pickMark(
  photo: Photo,
  options: { sharing: SharingNow },
): TemplateResult | typeof nothing {
  const { sharing } = options;
  if (sharing.step === "notSharing" || sharing.folderId !== photo.folderId) return nothing;
  if (!canShareOut(photo)) {
    return html`<span
      class="pointer-events-none absolute inset-0 bg-canvas/60"
      data-pick-mark="dimmed"
    ></span>`;
  }
  if (sharing.ids.includes(photo.id)) {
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
    class="pointer-events-none absolute right-1.5 top-1.5 h-6 w-6 rounded-full border-2 border-on-fill"
    data-pick-mark="ring"
  ></span>`;
}

/**
 * Says how a share ended, with toasts:
 * - no failure and the sheet opened -> nothing: the sheet itself is the answer
 * - some failed and the sheet opened -> one toast with how many were left out, with
 *   {@link copyDetailsAction} on the first failure
 * - every photo failed, or the sheet did not open -> one toast that nothing was shared, with
 *   {@link copyDetailsAction} on `sheetError`, else on the first failure
 */
export function sayHowSharingEnded(tally: ShareTally): void {
  const { shared, failures, sheetError } = tally;
  if (sheetError === undefined && failures.length === 0) return;
  if (sheetError === undefined && shared > 0) {
    const [reason = ""] = failures;
    toast(copy("share_photos.left_out", { count: failures.length }), {
      action: copyDetailsAction(reason),
    });
    return;
  }
  const raw = sheetError ?? failures[0];
  toast(
    copy("share_photos.not_shared"),
    raw === undefined ? {} : { action: copyDetailsAction(raw) },
  );
}

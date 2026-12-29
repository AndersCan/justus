import type { DeletedPhotoKept } from "@justus/core";
import { watch } from "@mantaq/lit";
import { html, nothing, type TemplateResult } from "lit-html";
import { repeat } from "lit-html/directives/repeat.js";
import { photoTile } from "#design/components/photo-tile.ts";
import { copy, t } from "../../copy/copy";
import { deletedPhotos, deletedPhotosActor } from "../../machines/deleted-photos/deleted-photos";

const DAY_MS = 24 * 60 * 60_000;

/** The day it goes counts as one. */
function daysLeft(photo: DeletedPhotoKept): number {
  return Math.max(1, Math.ceil((photo.endsAt - Date.now()) / DAY_MS));
}

function picture(photo: DeletedPhotoKept): TemplateResult {
  const { name, thumbUrl, isVideo } = photo;
  if (thumbUrl === undefined) {
    const kind = isVideo ? t("deleted_photos.video") : t("deleted_photos.photo");
    const fileName = name === undefined ? nothing : html`<span class="break-all">${name}</span>`;
    return html`<div
      class="flex aspect-square w-full flex-col items-center justify-center gap-1 bg-subtle p-2 text-center text-xs text-muted"
    >
      <span>${kind}</span>
      ${fileName}
    </div>`;
  }
  // How long the video is isn't known here: the mark alone says that it is one.
  return photoTile({ src: thumbUrl, alt: "", ...(isVideo ? { length: "" } : {}) });
}

interface ItemOptions {
  /** Its place in the list, from 1: what a photo without a name is called. */
  at: number;
  isSaving: boolean;
  isSaved: boolean;
}

function photoItem(photo: DeletedPhotoKept, options: ItemOptions): TemplateResult {
  const { at, isSaving, isSaved } = options;
  const { id, name = String(at), album, isVideo } = photo;
  const isResting = isSaving || isSaved;
  const label = isVideo
    ? copy("deleted_photos.save_video_label", { name, album })
    : copy("deleted_photos.save_photo_label", { name, album });
  // A disabled button would drop the focus of whoever just pressed it.
  const button = html`<button
    class="ui-btn-ghost mt-1 aria-disabled:opacity-50"
    type="button"
    aria-label=${isSaved ? nothing : label}
    aria-disabled=${isResting ? "true" : nothing}
    @click=${() => !isResting && deletedPhotos.save(id)}
  >
    ${isSaved ? t("deleted_photos.saved_one") : t("deleted_photos.save")}
  </button>`;
  return html`<li data-deleted-photo=${id}>
    <div class="overflow-hidden rounded-xl">${picture(photo)}</div>
    <p class="mt-1 truncate text-sm text-fg">${album}</p>
    <p class="text-xs text-muted">${t("deleted_photos.days_left", { days: daysLeft(photo) })}</p>
    ${button}
  </li>`;
}

/** On somebody's computer: what they deleted in the last 30 days, to save it from there. */
export function deletedPhotosPart(): TemplateResult {
  return html`${watch(deletedPhotosActor, ({ context: { photos, saved }, path }) => {
    if (photos.length === 0) return nothing;
    const isSaving = path[0] === "savingDeletedPhotos";
    const label = isSaving ? copy("deleted_photos.saving") : copy("deleted_photos.save_all");
    return html`<section class="space-y-4 border-t border-line pt-4" data-deleted-photos>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 class="text-base font-semibold text-fg">${t("deleted_photos.title")}</h2>
        <button
          class="ui-btn-ghost"
          type="button"
          data-save-all
          ?disabled=${isSaving}
          @click=${deletedPhotos.saveAll}
        >
          ${label}
        </button>
      </div>
      <ul class="grid grid-cols-2 gap-4 sm:grid-cols-4">
        ${repeat(
          photos,
          ({ id }) => id,
          (photo, index) =>
            photoItem(photo, { at: index + 1, isSaving, isSaved: saved.includes(photo.id) }),
        )}
      </ul>
    </section>`;
  })}`;
}

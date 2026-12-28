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
  const { thumbUrl, isVideo } = photo;
  if (thumbUrl === undefined) {
    return html`<div
      class="flex aspect-square w-full items-center justify-center bg-subtle text-xs text-muted"
    >
      ${t("deleted_photos.video")}
    </div>`;
  }
  // How long the video is isn't known here: the mark alone says that it is one.
  return photoTile({ src: thumbUrl, alt: "", ...(isVideo ? { length: "" } : {}) });
}

interface ItemOptions {
  isSaving: boolean;
  isSaved: boolean;
}

function photoItem(photo: DeletedPhotoKept, options: ItemOptions): TemplateResult {
  const { id, album } = photo;
  const button = options.isSaved
    ? html`<p class="mt-1 py-2 text-sm text-muted">${t("deleted_photos.saved_one")}</p>`
    : html`<button
        class="ui-btn-ghost mt-1"
        type="button"
        ?disabled=${options.isSaving}
        @click=${() => deletedPhotos.save(id)}
      >
        ${t("deleted_photos.save")}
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
          (photo) => photoItem(photo, { isSaving, isSaved: saved.includes(photo.id) }),
        )}
      </ul>
    </section>`;
  })}`;
}

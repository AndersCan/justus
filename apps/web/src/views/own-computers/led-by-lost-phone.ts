import type { SyncStatus } from "@justus/core";
import { html, nothing, type TemplateResult } from "lit-html";
import { t } from "../../copy/copy";
import { blocksActor } from "../../machines/blocks-machine";
import { friendsActor } from "../../machines/friends-machine";
import { presenceClockActor } from "../../machines/presence-clock-machine";
import { albumFromAlbum } from "../../machines/sharing/album-from-album";
import { buildPeople } from "../../utils/people";
import { peopleToAsk } from "../album-from-album-sheet";

interface LedByLostPhoneOptions {
  /** Undefined until this phone is reading this album: then it knows nobody to ask. */
  status: SyncStatus | undefined;
  /** In kid mode no album is made. */
  isKidMode: boolean;
}

function newAlbumButton(status: SyncStatus): TemplateResult | typeof nothing {
  const { friends } = friendsActor.snapshot().context;
  const { people } = buildPeople(status, [], friends, presenceClockActor.snapshot().context);
  const { blocked } = blocksActor.snapshot().context;
  const asked = peopleToAsk(people, { blocked });
  if (asked.length === 0) return nothing;
  function start(): void {
    albumFromAlbum.start({ name: status.folder.name, people: asked });
  }
  return html`<button
    class="ui-btn-primary mt-2 max-w-full"
    type="button"
    data-new-album-instead
    @click=${start}
  >
    ${t("album_from_album.menu")}
  </button>`;
}

/** On a new phone, in an album the person led on the lost one: nobody can let this phone add, so a new album is the way on. */
export function ledByLostPhonePart(options: LedByLostPhoneOptions): TemplateResult {
  const { status, isKidMode } = options;
  const newAlbum = status && !isKidMode ? newAlbumButton(status) : nothing;
  return html`<p class="text-sm text-fg" data-led-by-lost-phone>${t("new_phone.was_admin")}</p>
    ${newAlbum}`;
}

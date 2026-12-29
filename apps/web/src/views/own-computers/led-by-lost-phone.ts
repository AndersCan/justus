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
  /** Makes an album as anywhere else, when there is nobody to ask into it. */
  newAlbum: () => void;
}

type NewAlbumOptions = Pick<LedByLostPhoneOptions, "newAlbum">;

function newAlbumButton(status: SyncStatus, options: NewAlbumOptions): TemplateResult {
  const { friends } = friendsActor.snapshot().context;
  const { people } = buildPeople(status, [], friends, presenceClockActor.snapshot().context);
  const { blocked } = blocksActor.snapshot().context;
  const asked = peopleToAsk(people, { blocked });
  const isAlone = asked.length === 0;
  const label = isAlone ? t("gallery.new_album") : t("album_from_album.menu");
  function start(): void {
    if (isAlone) return options.newAlbum();
    albumFromAlbum.start({ name: status.folder.name, people: asked });
  }
  return html`<button
    class="ui-btn-primary mt-2 max-w-full"
    type="button"
    data-new-album-instead
    @click=${start}
  >
    ${label}
  </button>`;
}

/** On a new phone, in an album the person led on the lost one: nobody can let this phone add, so a new album is the way on. */
export function ledByLostPhonePart(options: LedByLostPhoneOptions): TemplateResult {
  const { status, isKidMode } = options;
  const button = status && !isKidMode ? newAlbumButton(status, options) : nothing;
  return html`<p class="text-sm text-fg" data-led-by-lost-phone>${t("new_phone.was_admin")}</p>
    ${button}`;
}

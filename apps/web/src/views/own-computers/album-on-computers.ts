import type { ComputersSummary, FolderSummary, Photo } from "@justus/core";
import { watch } from "@mantaq/lit";
import { html, nothing } from "lit-html";
import { t } from "../../copy/copy";
import { galleryActor } from "../../machines/gallery-machine";
import { ownComputers, ownComputersActor } from "../../machines/own-computer/own-computers";
import { pathFor } from "../../machines/router-machine";
import {
  albumLine,
  type AlbumOnComputer,
  albumOnComputers,
  isAllThere,
  isStuck,
  savingComputers,
} from "../../machines/own-computer/album-on-computer";
import { isOnlyYours } from "../../utils/holders";

export const CHECK_ICON = html`<svg
  width="16"
  height="16"
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="2.5"
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
>
  <path d="M5 12.5l4.5 4.5L19 7.5" />
</svg>`;

const COMPUTER_ICON = html`<svg
  width="16"
  height="16"
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="1.8"
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
>
  <path d="M5 5h14v10H5zM2.5 19h19" />
</svg>`;

const PHONE_ICON = html`<svg
  width="16"
  height="16"
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="1.8"
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
>
  <path d="M8 3h8a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM11 18h2" />
</svg>`;

interface WatchAlbumOptions {
  draw: (onComputers: AlbumOnComputer[]) => unknown;
}

/** Draws again when a computer says something, or photos come. Not for inside a watch of the gallery. */
export function watchAlbumOnComputers(albumId: string, options: WatchAlbumOptions) {
  const { draw } = options;
  return watch(ownComputersActor, ({ context: { summary } }) =>
    watch(galleryActor, ({ context: { photos, hasList } }) =>
      draw(hasList ? albumOnComputers(summary, { albumId, photos }) : []),
    ),
  );
}

/** Draws with the names of the person's computers, undefined until those are read, and again when they change. */
export function watchComputerNames(draw: (names: string[] | undefined) => unknown) {
  return watch(ownComputersActor, ({ context: { summary } }) =>
    draw(summary && savingComputers(summary).map(({ name }) => name)),
  );
}

interface BackupLineOptions {
  summary: ComputersSummary | undefined;
  /** The photos of every album. */
  photos: readonly Photo[];
}

/** Whether no computer and no other phone has any of the album. */
function isOnlyOnPhone(album: FolderSummary, options: BackupLineOptions): boolean {
  const { summary, photos } = options;
  const isAlone =
    summary !== undefined &&
    summary.owner === undefined &&
    !summary.isComputer &&
    summary.computers.length === 0;
  if (!isAlone || album.members !== 1) return false;
  return photos.every(({ holders }) => holders !== undefined && isOnlyYours(holders));
}

/** The line opens something. */
const CHEVRON = html`<span class="text-muted" aria-hidden="true">›</span>`;

/** As high as a finger needs, without pushing the photos down. */
const LINE = "ui-focus -my-2.5 flex min-h-11 items-center gap-2 text-left text-sm";

/** How that computer stands with the album, as words that carry their copy id. Same cases as `albumLine`. */
function albumWords(state: AlbumOnComputer) {
  const { computer, kind, photosLeft, notKept: n } = state;
  const { name } = computer;
  switch (kind) {
    case "unread":
      return nothing;
    case "off":
      return t("own_computers.is_off_on", { name });
    case "needsUpdate":
      return t("own_computers.update_to_see", { name });
    case "left":
      return t("own_computers.photos_left", { n: photosLeft, name });
    case "has":
      return n === 0
        ? t("own_computers.has_album", { name })
        : t("own_computers.has_album_except", { name, n });
    case "had":
      return n === 0
        ? t("own_computers.had_album", { name })
        : t("own_computers.had_album_except", { name, n });
  }
}

function computerLine(state: AlbumOnComputer) {
  const { identity, name } = state.computer;
  const words = albumWords(state);
  const label = html`<span class="min-w-0 [overflow-wrap:anywhere]">${words}</span>`;
  // Its sheet says no more than this line.
  if (state.kind === "needsUpdate") {
    return html`<div class="${LINE} text-muted" data-album-computer=${name}>
      ${COMPUTER_ICON} ${label}
    </div>`;
  }
  const isDone = isAllThere(state);
  const calm = isDone ? "text-fg" : "text-muted";
  const color = isStuck(state) ? "text-warn-fg" : calm;
  const icon = isDone ? html`<span class="text-ok-fg">${CHECK_ICON}</span>` : COMPUTER_ICON;
  function open() {
    ownComputers.open(identity);
  }
  return html`<div><button
    class="${LINE} ${color}"
    type="button"
    data-album-computer=${name}
    @click=${open}
  >
    ${icon}
    ${label}
    ${CHEVRON}
  </button></div>`;
}

/** Under an album's name: whether a computer of the person has it, or that only this phone does. Nothing while that is not known, or in an empty album. */
export function albumBackupLine(album: FolderSummary, options: BackupLineOptions) {
  const { summary } = options;
  const photos = options.photos.filter(({ folderId }) => folderId === album.id);
  if (photos.length === 0) return nothing;
  const states = albumOnComputers(summary, { albumId: album.id, photos });
  const known = states.find((state) => albumLine(state) !== undefined);
  if (known !== undefined) return computerLine(known);
  // It says so within seconds: the photos do not move down then.
  if (states.some(({ computer }) => computer.isOnline)) return html`<div class=${LINE}></div>`;
  if (!isOnlyOnPhone(album, { summary, photos })) return nothing;
  return html`<div><a class="${LINE} text-warn-fg" href=${pathFor("computers")} data-only-on-phone>
    ${PHONE_ICON} ${t("holders.only_on_your_phone")} ${CHEVRON}
  </a></div>`;
}

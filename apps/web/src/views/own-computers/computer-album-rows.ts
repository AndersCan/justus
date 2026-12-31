import type { FolderSummary, OwnComputer, Photo } from "@justus/core";
import { html, nothing } from "lit-html";
import { copy } from "../../copy/copy";
import {
  type AlbumOnComputer,
  albumOnComputer,
  isAllThere,
  isStuck,
} from "../../machines/own-computer/album-on-computer";
import { CHECK_ICON } from "./album-on-computers";
import { progressWords } from "./progress-words";

interface AlbumRowsOptions {
  /** Every album on this phone, archived ones too. */
  albums: readonly Pick<FolderSummary, "id" | "name">[];
  photos: readonly Photo[];
  /** The album whose page the sheet is over: its row comes first. */
  openId?: string;
}

/** What the computer has of one album, without its name. */
export function albumRowWords(state: AlbumOnComputer): string {
  const { kind, photosLeft, notKept } = state;
  if (kind === "unread") return copy("own_computers.album_left_here");
  return progressWords({ photosLeft, albumsLeft: 0, notKept }, { isOnline: kind === "has" });
}

function albumRow(name: string, state: AlbumOnComputer) {
  const isDone = isAllThere(state);
  const calm = isDone ? "text-ok-fg" : "text-muted";
  const color = isStuck(state) ? "text-warn-fg" : calm;
  const icon = isDone ? CHECK_ICON : nothing;
  return html`<li class="flex items-center justify-between gap-3 py-2 text-sm">
    <span class="min-w-0 flex-1 text-fg [overflow-wrap:anywhere]">${name}</span>
    <span class="flex max-w-[55%] items-center gap-1.5 text-right text-xs ${color}">
      ${icon}${albumRowWords(state)}
    </span>
  </li>`;
}

/** In a computer's sheet: each album and what is left to save of it. */
export function computerAlbumRows(computer: OwnComputer, options: AlbumRowsOptions) {
  const { albums, photos, openId } = options;
  const inOrder = albums.toSorted((one, other) => {
    return Number(other.id === openId) - Number(one.id === openId);
  });
  const rows = inOrder.flatMap(({ id, name }) => {
    const state = albumOnComputer(computer, { albumId: id, photos });
    return state === undefined ? [] : [albumRow(name, state)];
  });
  if (rows.length === 0) return nothing;
  return html`<ul
    class="mt-3 max-h-60 divide-y divide-line overflow-y-auto border-y border-line"
    data-computer-albums
  >
    ${rows}
  </ul>`;
}

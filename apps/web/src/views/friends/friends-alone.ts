import { watch } from "@mantaq/lit";
import type { Friend, Peer } from "@justus/core";
import { html, nothing, type TemplateResult } from "lit-html";
import { t } from "../../copy/copy";
import { foldersActor } from "../../machines/folders-machine";
import { isOutOfReach } from "../../utils/friend-albums";
import { personBadge } from "../person-badge";

const ALBUMS_UNKNOWN = new Set(["albumsNotLoaded", "loadingAlbums", "couldNotLoadAlbums"]);

interface OutOfReachOptions {
  met: readonly string[] | undefined;
}

/** After a move to a new phone the friends are on the list, but only an album or a new friend link brings the phones together. */
export function outOfReachLine(friend: Friend, options: OutOfReachOptions) {
  return watch(foldersActor, ({ path, context }) => {
    const { folders: shown, archived } = context;
    const isUnknown = ALBUMS_UNKNOWN.has(path[0] ?? "") && shown.length + archived.length === 0;
    const { identity, name } = friend;
    const albums = { folders: shown, archived };
    if (isUnknown || !isOutOfReach({ identity, met: options.met, ...albums })) return nothing;
    return html`<p class="w-full text-sm text-muted [overflow-wrap:anywhere]" data-out-of-reach>
      ${t("settings_friends.out_of_reach", { name })}
    </p>`;
  });
}

interface FriendsAloneOptions {
  peers: readonly Peer[];
  isBlocked: (identity: string) => boolean;
}

/**
 * The saved friends who have no row of their own as a peer, so that nobody is listed twice:
 * - a friend whose identity is the `id` of a peer -> left out
 * - a friend who is blocked -> left out, as they stand under Blocked people in Settings
 * - everybody else -> kept, in the order of `saved`
 */
export function friendsAlone(saved: readonly Friend[], options: FriendsAloneOptions): Friend[] {
  const peerIds = new Set(options.peers.map(({ id }) => id));
  return saved.filter(({ identity }) => !peerIds.has(identity) && !options.isBlocked(identity));
}

interface FriendRowOptions {
  /** Why the phone does not reach them; empty while that is not known. */
  status: string;
  /** While a friend is being removed no other row opens. */
  isDisabled: boolean;
  open: (identity: string) => void;
}

/**
 * The row of a friend who is no peer: the look of a row in `peer-list.ts`. This phone looks for nobody it shares no
 * album with, so its status says that and no more.
 * - a tap -> `open` with their identity
 * - the `li` -> `data-friend` with their identity
 */
export function friendRow(friend: Friend, options: FriendRowOptions): TemplateResult {
  const { identity, name } = friend;
  function open() {
    return options.open(identity);
  }
  return html`<li data-friend=${identity}>
    <button
      class="ui-focus flex min-h-11 w-full items-center gap-[12px] px-[12px] py-2 text-left text-fg"
      type="button"
      ?disabled=${options.isDisabled}
      @click=${open}
    >
      ${personBadge({ name, identity, size: "ui-avatar-sm" })}
      <span class="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-3">
        <span class="min-w-0 break-words font-medium">${name}</span>
        <span class="text-sm text-muted">${options.status}</span>
      </span>
      <span class="shrink-0 text-muted" aria-hidden="true">›</span>
    </button>
  </li>`;
}

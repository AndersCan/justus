import { html, nothing } from "lit-html";
import { watch } from "@mantaq/lit";
import type { FolderSummary, SyncMember, SyncStatus } from "@justus/core";
import { t } from "../copy/copy";
import { friendsActor } from "../machines/friends-machine";
import { shownName } from "../utils/people";
import { personBadge } from "./person-badge";

const FACES_AT_MOST = 3;

interface FacesOptions {
  friends: Readonly<Record<string, string>>;
  /** The first one is this phone. */
  hasYou: boolean;
}

function faces(members: readonly SyncMember[], options: FacesOptions) {
  const shown = members.slice(0, FACES_AT_MOST).map((member, index) => {
    const isYou = options.hasYou && index === 0;
    const name = isYou ? member.name : shownName(member, options.friends);
    const { key: memberKey, color, identity } = member;
    const badge = personBadge({ name, memberKey, color, identity, isYou, size: "ui-avatar-sm" });
    return html`<span class="flex rounded-full ring-2 ring-canvas">${badge}</span>`;
  });
  const rest = members.length - shown.length;
  const more = rest > 0 ? html`<span class="text-xs">+${rest}</span>` : nothing;
  return html`<span class="flex items-center gap-1" aria-hidden="true"
    ><span class="flex -space-x-1.5">${shown}</span>${more}</span
  >`;
}

interface PeopleLinkOptions {
  /** Undefined until this phone is reading this album: then the link has no faces yet. */
  status: SyncStatus | undefined;
}

/** Who is in the album, as faces: the way to its People page. */
export function peopleLink(album: FolderSummary, options: PeopleLinkOptions) {
  const all = options.status?.members ?? [];
  // Somebody's own computer is not one of the people.
  const members = album.keptForPerson ? all.slice(1) : all;
  const hasYou = album.keptForPerson === undefined;
  return html`<a
    class="ui-focus inline-flex min-h-11 shrink-0 items-center gap-2 text-sm text-muted hover:text-fg"
    href="/sharing/${encodeURIComponent(album.id)}"
    data-people-link
  >
    ${watch(friendsActor, ({ context }) => faces(members, { friends: context.friends, hasYou }))}
    ${t("gallery.invite_members")}
  </a>`;
}

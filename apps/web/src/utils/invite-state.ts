import type { FolderSummary, InviteLinkSummary } from "@justus/core";
import type { InviteLinkView } from "../machines/sharing/invite-link";

/** What the top of the invite sheet says about the one link the main button sends. */
export type InviteTop =
  | { kind: "nothingSent" }
  | { kind: "live"; endsAt: number }
  | { kind: "turnedOff" }
  | { kind: "ranOut"; endsAt: number };

export interface LinkStateOptions {
  view: InviteLinkView;
  now: number;
}

/** The album's links that work now, for the Active links list, the one ending last first. */
export function activeLinks(folder: FolderSummary, options: LinkStateOptions): InviteLinkSummary[] {
  const { view, now } = options;
  const invite = folder.invite;
  if (!invite || invite.code === view.offCode) return [];
  const turnedOff = view.gone?.folderId === folder.id && view.gone.why === "turnedOff";
  const links = invite.links ?? [];
  const working = links.filter((link) => link.endsAt > now);
  const shown = working.filter((link) => !(turnedOff && link.endsAt === view.gone?.endsAt));
  return shown.sort((a, b) => b.endsAt - a.endsAt);
}

/** The end of the live link: the latest end among the listed links that are not `beforeRemove`, and the link just made. */
export function liveLinkEnd(folder: FolderSummary, options: LinkStateOptions): number | undefined {
  const { view, now } = options;
  const invite = folder.invite;
  if (!invite || invite.code === view.offCode) return undefined;
  const listed = activeLinks(folder, options);
  const notBeforeRemove = listed.filter((link) => !link.beforeRemove);
  const ends = notBeforeRemove.map((link) => link.endsAt);
  const justMade = view.expiresAt;
  const notListedYet =
    justMade !== undefined && !listed.some((link) => link.endsAt === justMade && link.beforeRemove);
  const isSameLink = view.folderId === folder.id && view.code === invite.code;
  const isJustMadeLive = notListedYet && isSameLink && justMade > now;
  if (isJustMadeLive) {
    ends.push(justMade);
  }
  return ends.length > 0 ? Math.max(...ends) : undefined;
}

/** What the top of the sheet says: the live link, else the turned-off or ran-out link, else nothing sent. */
export function inviteTop(folder: FolderSummary, options: LinkStateOptions): InviteTop {
  const { view } = options;
  const live = liveLinkEnd(folder, options);
  if (live !== undefined) return { kind: "live", endsAt: live };
  // What was seen since the app started is newer than the album list; after a reload only the list knows.
  const gone = view.gone?.folderId === folder.id ? view.gone : folder.invite?.lastEnded;
  if (gone?.why === "turnedOff") return { kind: "turnedOff" };
  if (gone?.endsAt !== undefined) return { kind: "ranOut", endsAt: gone.endsAt };
  return { kind: "nothingSent" };
}

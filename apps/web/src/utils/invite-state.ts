import type { FolderSummary, InviteLinkSummary } from "@justus/core";
import type { InviteLinkView } from "../machines/sharing/invite-link";
import { VALID_FOR_MS, type ValidFor } from "../machines/sharing/invite-link-machine";

/** What the top of the invite sheet says about the one link the main button sends. */
export type InviteTop =
  | { kind: "nothingSent" }
  /** `sentBefore` is the end of the shorter link people have, while the longer one waits to be sent. */
  | { kind: "live"; endsAt: number; sentBefore?: number }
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
  if (live !== undefined) {
    const sentBefore = view.sentBefore;
    const isShorterAndListed =
      sentBefore !== undefined &&
      sentBefore.folderId === folder.id &&
      sentBefore.endsAt < live &&
      activeLinks(folder, options).some((link) => link.endsAt === sentBefore.endsAt);
    if (isShorterAndListed) {
      return { kind: "live", endsAt: live, sentBefore: sentBefore.endsAt };
    }
    return { kind: "live", endsAt: live };
  }
  const gone = view.gone;
  if (gone?.folderId === folder.id) {
    if (gone.why === "turnedOff") return { kind: "turnedOff" };
    if (gone.endsAt !== undefined) return { kind: "ranOut", endsAt: gone.endsAt };
  }
  return { kind: "nothingSent" };
}

interface LongerTimesOptions {
  now: number;
}

/** The times that make a link ending at `endsAt` last longer, shortest first: each must end at least a tenth of its length later. */
export function longerTimes(endsAt: number, options: LongerTimesOptions): ValidFor[] {
  return (Object.keys(VALID_FOR_MS) as ValidFor[]).filter((kind) => {
    const length = VALID_FOR_MS[kind];
    return options.now + length - endsAt >= length / 10;
  });
}

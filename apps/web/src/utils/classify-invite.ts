import type { AskSummary, FolderSummary } from "@justus/core";
import type { Known } from "../machines/sharing/join-request-machine";

/** What this phone already knows about an invite code: its own album, one it
 * joined through that code, a request still waiting, a link it was told no longer works, or nothing. A declined ask counts as nothing: it can be asked again.
 * An album this phone was removed from does not count: its code stays the same, and a link made after the Remove lets them ask to come back. */
export function classifyInvite(
  code: string,
  folders: readonly FolderSummary[],
  asks: readonly AskSummary[],
  linkEnd?: number,
): Known {
  const folder = folders.find((f) => f.invite?.code === code);
  const isRemoved = folder?.notice?.kind === "removed";
  if (folder && !isRemoved) {
    return folder.role === "creator"
      ? { kind: "own", folderId: folder.id }
      : { kind: "member", folderId: folder.id };
  }
  const ask = asks.find((a) => a.code === code);
  // The Admin's phone does not answer an ask through a link from before the Remove, so another link can be asked through.
  const isOtherLink = linkEnd !== undefined && linkEnd !== ask?.linkEnd;
  if (ask?.status === "waiting" && isRemoved && isOtherLink) return { kind: "new" };
  if (ask?.status === "waiting") return { kind: "waiting" };
  if (ask?.status === "linkOff" && linkTurnedAwayAnother(ask, linkEnd)) return { kind: "new" };
  if (ask?.status === "linkOff") return { kind: "stopped", why: ask.why };
  return { kind: "new" };
}

/** An ask turned away because its own link ended or ran out says nothing of another link. */
function linkTurnedAwayAnother(ask: AskSummary, linkEnd: number | undefined): boolean {
  if (ask.why !== "ended" && ask.why !== "expired") return false;
  return linkEnd !== undefined && linkEnd !== ask.linkEnd;
}

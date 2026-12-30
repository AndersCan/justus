import { isHexKey, peerName } from "../membership/records.ts";
import type { FoundJoinRequest } from "../membership/join.ts";
import type { ShownAsk } from "@justus/core";

interface AskOnRowOptions {
  /** Lowercase hex drive key of the request. */
  requesterKey: string;
  /** The identity the row showed. */
  askedBy: string | undefined;
  album: { id: string; name: string; shareKey: string };
}

/** The ask a tapped row showed, as if just read from the asker's phone. Undefined when the row did not say who asked, or when. */
export function askOnRow(
  shown: ShownAsk | undefined,
  options: AskOnRowOptions,
): FoundJoinRequest | undefined {
  const { requesterKey, askedBy, album } = options;
  if (!shown || !Number.isFinite(shown.requestedAt)) return undefined;
  if (askedBy === undefined || !isHexKey(askedBy)) return undefined;
  const { requestedAt, viaInvite = false, link } = shown;
  const request = {
    requesterKey,
    requesterName: peerName(shown.requesterName, "Unknown device"),
    folderId: album.id,
    folderName: album.name,
    shareKey: album.shareKey,
    requestedAt,
  };
  const linkEnd = link && { linkEnd: link.endsAt };
  return { request, identity: askedBy.toLowerCase(), viaInvite, ...linkEnd };
}

import { linkKindOf, type ValidFor } from "../machines/sharing/invite-link-machine";
import { copy } from "../copy/copy";
import type { InviteLinkSummary } from "@justus/core";
import { linkMadeAtText } from "./time";

/** A link's kind as it reads before "link": "the 1-day link". */
const LINK_KIND_WORD: Record<ValidFor, string> = {
  "10m": copy("link_kind.10_minute"),
  "1h": copy("link_kind.1_hour"),
  "1d": copy("link_kind.1_day"),
  "7d": copy("link_kind.7_day"),
};

/** How a link reads on its row and on a request card that came through it. */
export function linkName(link: InviteLinkSummary, now = Date.now()): string {
  const made = linkMadeAtText(link.madeAt, now);
  const maker = link.madeBy;
  const kindOf = linkKindOf(link);
  if (!kindOf) {
    const anyone = maker ?? copy("photo_holders.you_in_a_sentence");
    return copy("invite.link_made", { by: anyone, made });
  }
  const kind = LINK_KIND_WORD[kindOf];
  return maker === undefined
    ? copy("invite.link_you_made", { kind, made })
    : copy("invite.link_made_by", { kind, by: maker, made });
}

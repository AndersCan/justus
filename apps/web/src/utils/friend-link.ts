import { cleanPeerText, type FriendLink } from "@justus/core";
import { INVITE_PAGE } from "./invite-link";

/** Same cap as the backend's MAX_PEER_NAME: longest name read from a link or another phone. */
const MAX_LINK_NAME = 80;
const HEX64 = /^[0-9a-f]{64}$/i;
/** The page link and the `justus://join?` form the hosts open. An invite link has neither `f=`. */
const FRIEND_LINK =
  /(?:https:\/\/anderscan\.github\.io\/justus\/join\/?(?:\?[^\s#]*)?#|justus:\/\/join\?)([^\s]*)/i;

function linkOf(params: URLSearchParams): FriendLink | undefined {
  const secret = params.get("f");
  const owner = params.get("o");
  if (secret === null || owner === null) return undefined;
  if (!HEX64.test(secret) || !HEX64.test(owner)) return undefined;
  const name = cleanPeerText(params.get("a") ?? "", MAX_LINK_NAME);
  return { secret: secret.toLowerCase(), owner: owner.toLowerCase(), name };
}

/** docs/site/public/join/join.js reads this link; scripts/join-page.test.ts pins both. */
export function buildFriendLink(link: FriendLink): string {
  // The name is not the last: a full stop typed after the link would become part of it.
  const params = new URLSearchParams({ f: link.secret, o: link.owner, a: link.name, v: "1" });
  return `${INVITE_PAGE}#${params.toString()}`;
}

/** The friend link somewhere in the text; undefined when there is none. */
export function parseFriendLink(text: string): FriendLink | undefined {
  const match = FRIEND_LINK.exec(text);
  return match?.[1] === undefined ? undefined : linkOf(new URLSearchParams(match[1]));
}

/** The friend link a web address carries: `/join?f=…&o=…&a=…`. */
export function friendLinkFromAddress(address: Pick<Location, "pathname" | "search">) {
  const isJoinPage = address.pathname.toLowerCase().replace(/\/$/, "") === "/join";
  const link = isJoinPage ? linkOf(new URLSearchParams(address.search)) : undefined;
  return link === undefined ? undefined : buildFriendLink(link);
}

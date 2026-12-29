import { cleanPeerText, type FriendLink, JOIN_PAGE } from "@justus/core";

/** Same cap as the backend's MAX_PEER_NAME: longest name read from a link or another phone. */
const MAX_LINK_NAME = 80;
const HEX64 = /^[0-9a-f]{64}$/i;
/**
 * The page link and the `justus://join?` form the hosts open. An invite link looks the same, but has no `f=`.
 * The query has a limit, so that a long text full of half links is not read to its end for each of them.
 */
const LINKS =
  /(?:https:\/\/anderscan\.github\.io\/justus\/join\/?(?:\?[^\s#]{0,1000})?#|justus:\/\/join\?)([^\s]*)/gi;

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
  return `${JOIN_PAGE}#${params.toString()}`;
}

interface FoundLink {
  link: FriendLink;
  /** The link as it stands in the text. */
  written: string;
}

function findFriendLink(text: string): FoundLink | undefined {
  for (const [written, params] of text.matchAll(LINKS)) {
    const link = linkOf(new URLSearchParams(params));
    if (link !== undefined) return { link, written };
  }
  return undefined;
}

/** The first friend link in the text, also behind an invite link; undefined when there is none. */
export function parseFriendLink(text: string): FriendLink | undefined {
  return findFriendLink(text)?.link;
}

/** The text without its first friend link. */
export function withoutFriendLink(text: string): string {
  const found = findFriendLink(text);
  return found === undefined ? text : text.replace(found.written, () => "").trim();
}

/** The friend link a web address carries: `/join?f=…&o=…&a=…`. */
export function friendLinkFromAddress(address: Pick<Location, "pathname" | "search">) {
  const isJoinPage = address.pathname.toLowerCase().replace(/\/$/, "") === "/join";
  const link = isJoinPage ? linkOf(new URLSearchParams(address.search)) : undefined;
  return link === undefined ? undefined : buildFriendLink(link);
}

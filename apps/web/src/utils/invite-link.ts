import { cleanPeerText, JOIN_PAGE } from "@justus/core";
import { copy } from "../copy/copy";

/** Same cap as the backend's MAX_PEER_NAME: longest name read from a link or another phone. */
const MAX_LINK_NAME = 80;

/** What an invite link carries: the code, who to ask, when it ends. The names a joiner reads come
 * from the Admin's phone; `linkAlbum` is kept to compare with the real one; the warning shows it quoted. */
export type JoinInvite = {
  /** 64-hex invite code. */
  code: string;
  /** 64-hex identity drive key of the album's owner. */
  owner: string;
  /** When the link stops working, in ms since the epoch. Absent: never. */
  expiresAt?: number;
  /** The peer protocol of the phone that made the link: one above this phone's means Justus here is too old to join. Absent on links from 1.2.2 and before. */
  protocol?: number;
  /** The album name the link carried, trimmed. Absent when the link has none. */
  linkAlbum?: string;
};

/** Names the sender typed into the link, written only for the browser join page. The app keeps the album name to compare it with the one the Admin's phone sends. */
export type LinkHints = { album: string; ownerName: string };

export type ParsedInvite =
  | { kind: "invite"; invite: JoinInvite }
  | { kind: "old" }
  | { kind: "garbled" };

const HEX64 = /^[0-9a-f]{64}$/i;
const SECONDS = /^\d{1,12}$/;
const PROTOCOL = /^[1-9]\d{0,2}$/;
/** What this phone writes in its links: PEER_PROTOCOL in apps/backend/src/versions.ts, pinned by scripts/join-page.test.ts. */
export const OWN_PROTOCOL = 8;
const PAGE_LINK = /https:\/\/anderscan\.github\.io\/justus\/join\/?#([^\s]*)/i;
const LINK = /justus:\/\/join\?([^\s]*)/i;
const OLD_LINK = /justus:\/\/join\/[0-9a-f]{64}(?![0-9a-f])(?:\?([^\s]*))?/i;

/** The owner as the joiner reads them: their name, or "the person who invited you" when this phone
 * does not know it. "" and the backend's stand-in "the Admin" (DEFAULT_ASK_OWNER, records.ts) both mean
 * unknown, so someone who really is named "the Admin" reads as unknown too.
 * `at`: "start" when the name opens a sentence. */
export function ownerShown(name: string, at: "start" | "mid"): string {
  const clean = cleanPeerText(name, MAX_LINK_NAME);
  if (clean === "" || clean === "the Admin") {
    return at === "start"
      ? copy("invite_link.the_person_who_invited_you_2")
      : copy("invite_link.the_person_who_invited_you");
  }
  return clean;
}

export interface AlbumShownOptions {
  /** The album name the link carried, if any. */
  linkAlbum: string | undefined;
}

/** The album name a joiner reads: the Admin's when known, else the link's name, else "". */
export function albumShown(album: string, options: AlbumShownOptions): string {
  if (album !== "") return album;
  return cleanPeerText(options.linkAlbum ?? "", MAX_LINK_NAME);
}

/** True when the link carried an album name and the Admin's phone sent a different one (trim and case ignored). An empty name on either side never differs. */
export function linkNamedOtherAlbum(linkAlbum: string | undefined, album: string): boolean {
  const link = (linkAlbum ?? "").trim().toLowerCase();
  const heard = album.trim().toLowerCase();
  return link !== "" && heard !== "" && link !== heard;
}

/** docs/site/public/join/join.js reads this link; scripts/join-page.test.ts pins both. */
export function buildInviteLink(invite: JoinInvite & LinkHints): string {
  const params = new URLSearchParams({
    i: invite.code.toLowerCase(),
    o: invite.owner.toLowerCase(),
    ...(invite.expiresAt === undefined ? {} : { e: String(Math.floor(invite.expiresAt / 1000)) }),
    ...(invite.protocol === undefined ? {} : { v: String(invite.protocol) }),
    n: invite.album,
    a: invite.ownerName,
  });
  return `${JOIN_PAGE}#${params.toString()}`;
}

/** The packed page-link form, unpadded base64url. Layout: docs/site/public/join/join.js. */
const PACKED_RUN = /^[A-Za-z0-9_-]+/;
const PACKED_HEAD = 69;

function base64UrlBytes(run: string): Uint8Array | undefined {
  if (run.length % 4 === 1) return undefined;
  const padded = run
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .padEnd(Math.ceil(run.length / 4) * 4, "=");
  try {
    return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
  } catch {
    return undefined;
  }
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (x) => x.toString(16).padStart(2, "0")).join("");
}

function parsePacked(fragment: string): ParsedInvite {
  const bytes = base64UrlBytes(PACKED_RUN.exec(fragment)?.[0] ?? "");
  if (!bytes) return { kind: "garbled" };
  const isWholeVersionOne = bytes.length >= PACKED_HEAD && bytes[0] === 1;
  if (!isWholeVersionOne) return { kind: "garbled" };
  const end = new DataView(bytes.buffer).getUint32(65);
  const names = bytes.subarray(PACKED_HEAD);
  const nul = names.indexOf(0);
  // Bad UTF-8 decodes to U+FFFD rather than rejecting the invite.
  const album = cleanPeerText(
    new TextDecoder().decode(nul === -1 ? names : names.subarray(0, nul)),
    MAX_LINK_NAME,
  );
  return {
    kind: "invite",
    invite: {
      code: hex(bytes.subarray(1, 33)),
      owner: hex(bytes.subarray(33, 65)),
      ...(end === 0 ? {} : { expiresAt: end * 1000 }),
      ...(album === "" ? {} : { linkAlbum: album }),
    },
  };
}

/** Finds an invite link anywhere in the text: the https page link or `justus://join?`. Old-style links are `old`; bare keys are garbled. */
export function parseInviteLink(text: string): ParsedInvite {
  const page = PAGE_LINK.exec(text);
  const match = page ?? LINK.exec(text);
  if (!match) {
    return OLD_LINK.test(text) ? { kind: "old" } : { kind: "garbled" };
  }
  // A page link without i= carries the packed form; the justus:// link never does.
  const hasKeyParam = new URLSearchParams(match[1]).has("i");
  if (page !== null && !hasKeyParam) return parsePacked(match[1]);
  const params = new URLSearchParams(match[1]);
  const code = params.get("i");
  const owner = params.get("o");
  if (code === null || owner === null || !HEX64.test(code) || !HEX64.test(owner)) {
    return { kind: "garbled" };
  }
  const end = params.get("e");
  if (end !== null && (!SECONDS.test(end) || Number(end) <= 0)) return { kind: "garbled" };
  // Only a hint about who must update: a number that cannot be read never spoils the link.
  const protocol = PROTOCOL.exec(params.get("v") ?? "")?.[0];
  const linkAlbum = cleanPeerText(params.get("n") ?? "", MAX_LINK_NAME);
  return {
    kind: "invite",
    invite: {
      code: code.toLowerCase(),
      owner: owner.toLowerCase(),
      ...(end === null ? {} : { expiresAt: Number(end) * 1000 }),
      ...(protocol === undefined ? {} : { protocol: Number(protocol) }),
      ...(linkAlbum === "" ? {} : { linkAlbum }),
    },
  };
}

/** The invite link a web address carries: `/join?i=…&o=…` reads as the https invite link the app hands out, album name included, without the inviter's name. An invite that cannot be read, such as one cut off in a chat, comes back as it is, so that the person is told. Anything else: undefined. */
export function inviteLinkFromAddress(pathname: string, search: string): string | undefined {
  if (pathname.toLowerCase().replace(/\/$/, "") !== "/join") return undefined;
  if (!search.startsWith("?")) return undefined;
  if (!new URLSearchParams(search).has("i")) return undefined;
  const link = `justus://join${search}`;
  const parsed = parseInviteLink(link);
  return parsed.kind === "invite"
    ? buildInviteLink({ ...parsed.invite, album: parsed.invite.linkAlbum ?? "", ownerName: "" })
    : link;
}

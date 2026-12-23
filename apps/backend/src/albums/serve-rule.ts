/**
 * Who gets an album's drives: the pure rule behind `mayServe`. The photo store
 * finds which album a core belongs to and what this phone knows of that album.
 */
import type { MembershipNote } from "./membership-note";

/** What this phone knows of one album when a peer asks for one of its drives. Identities are lower-case hex. */
export type AlbumServing = {
  /** False until the album's lists were looked for once since start, also when they turned out not to be here. */
  areListsRead: boolean;
  /** The Admin's identity, when known. */
  admin: string | undefined;
  /** Identity to the newest checked note about it. */
  notes: Readonly<Record<string, MembershipNote>>;
  /** Identities on the removed list, with the counter of the "out" note behind the entry when the list names it. */
  removed: ReadonlyMap<string, number | undefined>;
  /** Identities known to hold a listed drive. */
  holders: ReadonlySet<string>;
  /** Admin's phone: identities being let in right now. */
  arriving: ReadonlySet<string>;
};

export type ServeReason =
  | "unproven"
  | "removed"
  | "admin"
  | "listsUnread"
  | "noteIn"
  | "holder"
  | "arriving"
  | "stranger";

export type ServeDecision = { isServed: boolean; reason: ServeReason };

interface MayBeInOptions {
  album: AlbumServing;
  /** The album lists somebody whose identity this phone does not know. */
  isSomebodyUnknown: boolean;
}

function refuse(reason: ServeReason): ServeDecision {
  return { isServed: false, reason };
}

function serve(reason: ServeReason): ServeDecision {
  return { isServed: true, reason };
}

/** An "in" note beats the removed list only when it is provably newer. Without a counter on the list, the list wins. */
function isRemoved(identity: string, album: AlbumServing): boolean {
  const note = album.notes[identity];
  if (note?.state === "out") return true;
  if (!album.removed.has(identity)) return false;
  const listedAt = album.removed.get(identity);
  return !note || listedAt === undefined || note.counter <= listedAt;
}

/**
 * Whether to show `identity` this phone's own "in" note: they are in the album, or may be,
 * because somebody listed is not known yet. It gives no drive, so unread lists do not matter.
 */
export function mayBeInAlbum(identity: string, options: MayBeInOptions): boolean {
  const { album, isSomebodyUnknown } = options;
  if (isRemoved(identity, album)) return false;
  return isSomebodyUnknown || album.notes[identity]?.state === "in" || album.holders.has(identity);
}

/** Everybody who gets the album's drives now, for a phone that puts the album away and keeps no list of it. */
export function peopleServed(album: AlbumServing): string[] {
  const { admin, notes, holders, arriving } = album;
  const named = [...Object.keys(notes), ...holders, ...arriving];
  const people = new Set(admin === undefined ? named : [admin, ...named]);
  const known = { ...album, areListsRead: true };
  return [...people].filter((identity) => decideServing(identity, known).isServed);
}

/** First match wins. Not knowing somebody is never a yes. */
export function decideServing(identity: string | undefined, album: AlbumServing): ServeDecision {
  if (identity === undefined) return refuse("unproven");
  if (isRemoved(identity, album)) return refuse("removed");
  if (identity === album.admin) return serve("admin");
  // The list may still name this person as removed.
  if (!album.areListsRead) return refuse("listsUnread");
  if (album.notes[identity]?.state === "in") return serve("noteIn");
  if (album.holders.has(identity)) return serve("holder");
  if (album.arriving.has(identity)) return serve("arriving");
  return refuse("stranger");
}

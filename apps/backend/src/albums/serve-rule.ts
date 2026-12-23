/**
 * Who gets an album's drives: the pure rule behind `mayServe`. The photo store
 * finds which album a core belongs to and what this phone knows of that album.
 */
import type { MembershipNote } from "./membership-note";

/** What this phone knows of one album when a peer asks for one of its drives. Identities are lower-case hex. */
export type AlbumServing = {
  /** False once the album is locked or already left. */
  isOurs: boolean;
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
  | "notOurs"
  | "admin"
  | "listsUnread"
  | "noteIn"
  | "holder"
  | "arriving"
  | "stranger";

export type ServeDecision = { isServed: boolean; reason: ServeReason };

function no(reason: ServeReason): ServeDecision {
  return { isServed: false, reason };
}

function yes(reason: ServeReason): ServeDecision {
  return { isServed: true, reason };
}

interface DecideOptions {
  album: AlbumServing;
}

/** An "in" note beats the removed list only when it is provably newer. Without a counter on the list, the list wins. */
function isRemoved(identity: string, album: AlbumServing): boolean {
  const note = album.notes[identity];
  if (note?.state === "out") return true;
  if (!album.removed.has(identity)) return false;
  const listedAt = album.removed.get(identity);
  return !note || listedAt === undefined || note.counter <= listedAt;
}

/** First match wins. */
export function decideServing(identity: string | undefined, options: DecideOptions): ServeDecision {
  const { album } = options;
  if (identity === undefined) return no("unproven");
  if (isRemoved(identity, album)) return no("removed");
  if (!album.isOurs) return yes("notOurs");
  if (identity === album.admin) return yes("admin");
  // The list may still name this person as removed.
  if (!album.areListsRead) return no("listsUnread");
  if (album.notes[identity]?.state === "in") return yes("noteIn");
  if (album.holders.has(identity)) return yes("holder");
  if (album.arriving.has(identity)) return yes("arriving");
  return no("stranger");
}

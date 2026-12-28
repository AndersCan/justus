/**
 * Who gets an album's drives: the pure rule behind `mayServe`. The photo store
 * finds which album a core belongs to and what this phone knows of that album.
 */
import type { Whose } from "../devices/known-devices";
import type { Standings } from "./album-standings";
import { isGivenAlbum, type StandingName } from "./person-in-album-machine";

/** What this phone knows of one album when a peer asks for one of its drives. Identities are lower-case hex. */
export type AlbumServing = {
  /** False until the album's lists were looked for once since start, also when they turned out not to be here. */
  areListsRead: boolean;
  /** The Admin's identity, when known. */
  admin: string | undefined;
  standings: Standings;
  /** The person of this device, while it is in the album: their other devices get it from here. No standing says so. */
  self?: string;
  /** Whose device this is: a computer gets what its person gets. Decision in docs/adr/0009-a-person-has-devices.md. */
  whose: (identity: string) => Whose;
};

export type ServeReason = "unproven" | "admin" | "listsUnread" | "shutOut" | StandingName;

export type ServeDecision = { isServed: boolean; reason: ServeReason };

interface MayBeInOptions {
  album: AlbumServing;
  /** The album lists somebody whose identity this phone does not know. */
  isSomebodyUnknown: boolean;
}

/** Whether the Admin's word or their own is that they are not in the album, or their person shut the computer out. */
export function isOut(name: ServeReason): boolean {
  return name === "removing" || name === "removed" || name === "left" || name === "shutOut";
}

type DeviceStanding = { person: string; name: StandingName | "shutOut" };

/** How the device stands in the album: as its person. A place of its own, from before it was theirs, can only take away. */
function standingOf(identity: string, album: AlbumServing): DeviceStanding {
  const { person, isShutOut } = album.whose(identity);
  if (isShutOut) return { person, name: "shutOut" };
  const own = album.standings[identity]?.name ?? "unknown";
  if (isOut(own)) return { person, name: own };
  const name = album.standings[person]?.name ?? "unknown";
  return { person, name: person === album.self && !isOut(name) ? "inAlbum" : name };
}

interface PersonOptions {
  person: string;
}

/** Whether the album says anything about the person: they are in it, or were. Who only asked is nobody here yet. */
export function isAbout(album: AlbumServing, options: PersonOptions): boolean {
  const { person } = options;
  const name = album.standings[person]?.name ?? "unknown";
  const isTheirs = person === album.admin || person === album.self;
  return isTheirs || (name !== "unknown" && name !== "asked");
}

/**
 * Whether to show `identity` this phone's own "in" note: they are in the album, or may be,
 * because somebody listed is not known yet. It gives no drive, so unread lists do not matter.
 */
export function mayBeInAlbum(identity: string, options: MayBeInOptions): boolean {
  const { album, isSomebodyUnknown } = options;
  const { name } = standingOf(identity, album);
  return !isOut(name) && (isSomebodyUnknown || name === "inAlbum");
}

/** Everybody who gets the album's drives now, for a phone that puts the album away and keeps no list of it. */
export function peopleServed(album: AlbumServing): string[] {
  const { admin, standings } = album;
  const people = new Set([...(admin === undefined ? [] : [admin]), ...Object.keys(standings)]);
  const known = { ...album, areListsRead: true };
  return [...people].filter((identity) => decideServing(identity, known).isServed);
}

/** First match wins. Not knowing somebody is never a yes. */
export function decideServing(identity: string | undefined, album: AlbumServing): ServeDecision {
  if (identity === undefined) return { isServed: false, reason: "unproven" };
  const { person, name } = standingOf(identity, album);
  if (name === "shutOut" || isOut(name)) return { isServed: false, reason: name };
  if (person === album.self) return { isServed: true, reason: name };
  if (person === album.admin) return { isServed: true, reason: "admin" };
  // The lists may say by now that this person is out.
  if (!album.areListsRead) return { isServed: false, reason: "listsUnread" };
  return { isServed: isGivenAlbum(name), reason: name };
}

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
  /** The new phones of the device's person that count, for that device. Unset where nobody lost a phone. */
  phonesOf?: (identity: string) => readonly string[];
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

/**
 * A computer that is nobody's now, and was somebody's who is out: it is out too, or that person could sign a
 * list without it to go on getting the album by the place it had of its own.
 */
function formerlyOut(identity: string, album: AlbumServing): StandingName | undefined {
  if (identity === album.admin) return undefined;
  const { formerly = [] } = album.whose(identity);
  const names = formerly.map((person) => {
    const phones = phonesOf(person, album);
    return nameOfPerson(person, { standings: album.standings, phones });
  });
  return names.find(isOut);
}

type DeviceStanding = { person: string; name: StandingName | "shutOut" };

/** How the device stands in the album: as its person. A place of its own, from before it was theirs, can only take away. */
function standingOf(identity: string, album: AlbumServing): DeviceStanding {
  const { person, isShutOut } = album.whose(identity);
  if (isShutOut) return { person, name: "shutOut" };
  const own = album.standings[identity]?.name ?? "unknown";
  if (isOut(own)) return { person, name: own };
  const out = formerlyOut(identity, album);
  if (out !== undefined) return { person, name: out };
  const name = nameOfPerson(person, {
    standings: album.standings,
    phones: phonesOf(identity, album),
  });
  return { person, name: person === album.self && !isOut(name) ? "inAlbum" : name };
}

function phonesOf(identity: string, album: AlbumServing): readonly string[] {
  return album.phonesOf?.(identity) ?? [];
}

interface NameOptions {
  standings: Standings;
  /** The person's new phones that count. */
  phones: readonly string[];
}

/**
 * A person is in the album when one of their phones is. After a Remove only a yes to a phone counts: the lists
 * read here can be from before it, and still name another phone of theirs.
 */
function nameOfPerson(person: string, options: NameOptions): StandingName {
  const { standings, phones } = options;
  const name = standings[person]?.name ?? "unknown";
  if (isGivenAlbum(name)) return name;
  const letIn = phones.find((phone) => {
    const { name: own = "unknown", counter = 0 } = standings[phone] ?? {};
    const isSaid = own === "lettingIn" || counter > 0;
    return isGivenAlbum(own) && (isSaid || !isOut(name));
  });
  return (letIn === undefined ? undefined : standings[letIn]?.name) ?? name;
}

interface PersonOptions {
  person: string;
  /** All of the person's phones, when they lost one. */
  phones?: readonly string[];
}

/** Whether the album says anything about the person: they are in it, or were. Who only asked is nobody here yet. */
export function isAbout(album: AlbumServing, options: PersonOptions): boolean {
  const { person, phones = [] } = options;
  return [person, ...phones].some((phone) => {
    const name = album.standings[phone]?.name ?? "unknown";
    const isTheirs = phone === album.admin || phone === album.self;
    return isTheirs || (name !== "unknown" && name !== "asked");
  });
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
  const isAdmin = [person, ...phonesOf(identity, album)].some((phone) => phone === album.admin);
  if (isAdmin) return { isServed: true, reason: "admin" };
  // The lists may say by now that this person is out.
  if (!album.areListsRead) return { isServed: false, reason: "listsUnread" };
  return { isServed: isGivenAlbum(name), reason: name };
}

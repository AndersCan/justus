/** What this phone knows of an album, put together for the rule on who gets its drives. */
import {
  type JoinLog,
  DRIVE_PATH_MEMBERS,
  DRIVE_PATH_VIEWERS,
  MAX_PEER_JSON_BYTES,
  readRecord,
} from "../membership/join";
import {
  isHexKey,
  isTextJSON,
  parseEarlier,
  parseRegistry,
  parseViewers,
} from "../membership/records";
import type { AlbumLists } from "../photos/copies-on-lists";
import type { Drive } from "../ports/drive-store";
import { type ListsNews, type Standings, tellPerson } from "./album-standings";
import { firstStandings } from "./first-standings";
import { type MembershipNote, parseNote } from "./membership-note";
import { DRIVE_PATH_REMOVED, removedPeopleIn, type RemovedPerson } from "./removed-people";
import type { AlbumServing } from "./serve-rule";
import type { ServingAlbum } from "./serving";

/** How many drives that left an album's lists are saved with it. */
export const MAX_LEFT_DRIVES = 100;

const DRIVE_PATH_EARLIER = "/earlier.json";

/** The lists on the Admin's drive. A list that could not be read is undefined. */
export type ServingLists = {
  /** Drive keys of the Collaborators and Viewers. */
  members: string[] | undefined;
  viewers: string[] | undefined;
  removed: RemovedPerson[] | undefined;
  /** Both lists of people are the newest this phone knows of, so whoever is on neither is off them. */
  areNewest: boolean;
  /** The removed list is the newest too. Until then somebody can be off the lists with nothing to say why. */
  isRemovedNewest: boolean;
};

/** For an album whose lists cannot be read any more: nothing is left to wait for. */
export const NO_LISTS: ServingLists = {
  members: undefined,
  viewers: undefined,
  removed: undefined,
  areNewest: false,
  isRemovedNewest: false,
};

/** The drives of the people listed, as one text to compare two readings by. */
export function peopleListed(lists: ServingLists | undefined): string {
  return [...(lists?.members ?? []), ...(lists?.viewers ?? [])].toSorted().join();
}

interface ReadListsOptions {
  log: JoinLog;
  timeoutMs: number;
  /** The lists as read before: what cannot be read now stays as it was. */
  before: ServingLists | undefined;
}

type ReadListOptions = Omit<ReadListsOptions, "before"> & { path: string };

interface ReadList {
  /** Null for a list that is not there or could not be read. */
  text: string | null;
  isNewest: boolean;
}

/**
 * One list, and whether it is the newest or this phone knows that there is none. Part of a change to an album
 * can be here without the rest: a new Viewer is off one list before the other one names them.
 */
async function readPeopleList(drive: Drive, options: ReadListOptions): Promise<ReadList> {
  const { path, timeoutMs } = options;
  const newest = drive.readSmall(path, MAX_PEER_JSON_BYTES, { timeoutMs, older: false }).then(
    (text) => ({ text: text ?? null, isNewest: true }),
    () => undefined,
  );
  // Both at once, so that together they take no longer than one.
  const older = readRecord(drive, options);
  return (await newest) ?? { text: await older, isNewest: false };
}

/** Never throws, and ends within `timeoutMs` also when no phone online has the lists. */
export async function readServingLists(
  drive: Drive,
  options: ReadListsOptions,
): Promise<ServingLists> {
  const { before, ...reading } = options;
  const [members, viewers, removed] = await Promise.all([
    readPeopleList(drive, { ...reading, path: DRIVE_PATH_MEMBERS }),
    readPeopleList(drive, { ...reading, path: DRIVE_PATH_VIEWERS }),
    readPeopleList(drive, { ...reading, path: DRIVE_PATH_REMOVED }),
  ]);
  const { text } = members;
  return {
    members: text === null ? before?.members : Object.keys(parseRegistry(text).members),
    viewers:
      viewers.text === null ? before?.viewers : Object.keys(parseViewers(viewers.text).viewers),
    removed: removed.text === null ? before?.removed : removedPeopleIn(removed.text),
    areNewest: members.isNewest && viewers.isNewest,
    isRemovedNewest: removed.isNewest,
  };
}

/** The people on both lists, and the earlier drives; undefined unless all are the newest this phone knows of. Never throws. */
export async function readNewestLists(
  drive: Drive,
  options: Omit<ReadListsOptions, "before">,
): Promise<AlbumLists | undefined> {
  const [members, viewers, earlier] = await Promise.all([
    readPeopleList(drive, { ...options, path: DRIVE_PATH_MEMBERS }),
    readPeopleList(drive, { ...options, path: DRIVE_PATH_VIEWERS }),
    readPeopleList(drive, { ...options, path: DRIVE_PATH_EARLIER }),
  ]);
  if (!members.isNewest || !viewers.isNewest || !earlier.isNewest) return undefined;
  let isReadable = true;
  const drives = parseEarlier(earlier.text, () => {
    isReadable = false;
  });
  if (!isReadable) return undefined;
  return {
    earlier: drives,
    members: parseRegistry(members.text).members,
    viewers: parseViewers(viewers.text).viewers,
  };
}

/** The parts of an album's saved record that name its drives and people. */
export type ServingRecord = {
  id: string;
  role: string;
  shareKey: string;
  driveKey?: string;
  invite?: { owner?: string };
  keyring?: string;
  earlierAdmins?: string[];
  pastKeys?: string[];
  earlier?: { key: string }[];
  formerSelf?: string[];
  unreadDrives?: string[];
  /** Drives that left the lists of an Originals album, see `leftDrivesOf`. */
  leftDrives?: string[];
  answers?: Record<string, "accepted" | "declined">;
  removals?: Record<string, unknown>;
  /** Admin: let in and then blocked, and it is not known whether they have the album. They get nothing of it. */
  unsureYeses?: string[];
  /** Admin: this phone looked once whose each drive on the lists is. */
  areHoldersKnown?: true;
  /** Admin: drives being taken off the lists, after a Remove. */
  moveOwed?: string[];
  notes?: Record<string, MembershipNote>;
  holders?: SavedHolders;
  /** Set when this phone put the album away. */
  isPutAway?: true;
  /** Missing until the lists were read once, as in an album just joined, and on one saved by an earlier version. */
  standings?: Standings;
  /** An album put away: who was in it then. */
  people?: string[];
};

/** Drive key to the identity its signed device file proved, so that a restart does not make its holder a stranger. */
export type SavedHolders = Record<string, string>;

/** Entries that are not two keys are left out. */
export function parseHolders(raw: unknown): SavedHolders {
  if (!isTextJSON(raw)) return {};
  return Object.fromEntries(
    Object.entries(raw).flatMap(([key, identity]) => {
      if (!isHexKey(key) || typeof identity !== "string" || !isHexKey(identity)) return [];
      return [[key.toLowerCase(), identity.toLowerCase()]];
    }),
  );
}

/** Undefined for a record from before people were saved. */
export function parsePeople(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw.flatMap((identity: unknown) => {
    return typeof identity === "string" && isHexKey(identity) ? [identity.toLowerCase()] : [];
  });
}

export interface ServingAlbumOptions {
  /** Undefined until the lists were looked for once. */
  lists: ServingLists | undefined;
  /** Drives open for this album. */
  openDrives: string[];
  /** The Admin's drive and this phone's own, once the album is open. */
  adminDrive: string | undefined;
  selfDrive: string | undefined;
  /** The Admin's own keyring drive for the album, on the Admin's phone. */
  ownKeyring?: string;
  /** Whose drive this is, by its signed device file as read since start. */
  identityOf(driveKey: string): string | undefined;
  /** The person of this device, while it is in the album. */
  self?: string;
  /** Whose device this is. */
  whose: AlbumServing["whose"];
  phonesOf?: AlbumServing["phonesOf"];
}

type NamedDrives = { named: readonly (string | undefined)[]; drives: ReadonlySet<string> };

/** What each record named when it was last looked at. */
const lastNamed = new WeakMap<ServingRecord, NamedDrives>();

/**
 * Every album is looked at for every core a peer asks for, and its drives are nearly always the same as the
 * last time. The names are read anew each time, and the set made of them is used again only while they are equal.
 */
function drivesOf(record: ServingRecord, options: ServingAlbumOptions): ReadonlySet<string> {
  const { lists, openDrives, adminDrive, selfDrive, ownKeyring } = options;
  const named = [
    record.shareKey,
    record.driveKey,
    record.keyring,
    ownKeyring,
    adminDrive,
    selfDrive,
    ...(record.earlierAdmins ?? []),
    ...(record.pastKeys ?? []),
    ...(record.earlier ?? []).map(({ key }) => key),
    ...(record.formerSelf ?? []),
    ...(record.unreadDrives ?? []),
    ...(record.leftDrives ?? []),
    // Before the lists are read: another album must not be the only one that names them.
    ...Object.keys(record.holders ?? {}),
    ...(lists?.members ?? []),
    ...(lists?.viewers ?? []),
    ...(lists?.removed ?? []).map(({ key }) => key),
    ...openDrives,
  ];
  const last = lastNamed.get(record);
  const isSame =
    last?.named.length === named.length && named.every((key, at) => key === last.named[at]);
  if (last && isSame) return last.drives;
  const drives = keysAmong(named);
  lastNamed.set(record, { named, drives });
  return drives;
}

/** A key names the same drive in upper case, and must not pass for another one. */
function keysAmong(named: readonly (string | undefined)[]): Set<string> {
  return new Set(named.flatMap((key) => (key ? [key.toLowerCase()] : [])));
}

function ownDrivesOf(record: ServingRecord, options: ServingAlbumOptions): Set<string> {
  const { selfDrive, ownKeyring } = options;
  const asAdmin = record.role === "creator" ? [record.shareKey] : [];
  return keysAmong([
    record.driveKey,
    selfDrive,
    ownKeyring,
    ...(record.formerSelf ?? []),
    ...asAdmin,
  ]);
}

/** The Admin's drives were checked when the album was joined, and a holder is saved once their drive proved who they are. */
function provenDrivesOf(record: ServingRecord, options: ServingAlbumOptions): Set<string> {
  return keysAmong([
    ...ownDrivesOf(record, options),
    record.shareKey,
    options.adminDrive,
    ...Object.keys(record.holders ?? {}),
  ]);
}

interface RemovedOptions extends ServingAlbumOptions {
  /** Drive key to identity of the drives listed now. */
  known: SavedHolders;
}

function removedOf(record: ServingRecord, options: RemovedOptions) {
  const { lists, identityOf, known } = options;
  const removed = new Map<string, number | undefined>();
  if (record.role === "creator") {
    for (const identity of Object.keys(record.removals ?? {})) removed.set(identity, undefined);
  }
  for (const person of lists?.removed ?? []) {
    const holder = identityOf(person.key);
    // The Admin did not know who it was, and has let them in again since with another drive.
    const isBack =
      person.identity === undefined &&
      Object.keys(known).some((key) => key !== person.key && known[key] === holder);
    const identity = person.identity ?? holder;
    // Written before the Admin signed anything about them, so any signed note is newer.
    const counter = person.identity === undefined ? 0 : person.counter;
    if (identity !== undefined && !isBack) removed.set(identity, counter);
  }
  return removed;
}

/** Where everybody stands in the album. */
export function standingsIn(record: ServingRecord): Standings {
  const { people } = record;
  if (people === undefined) return record.standings ?? firstStandings(record);
  // An album put away keeps only who was in it.
  return people.reduce<Standings>(
    (standings, identity) =>
      tellPerson(standings, { identity, news: { type: "listsRead", payload: { says: "listed" } } }),
    {},
  );
}

/** What the lists say about everybody; undefined while there is nothing to go by. */
export function listsNewsOf(
  record: ServingRecord,
  options: ServingAlbumOptions,
): ListsNews | undefined {
  const { lists } = options;
  // An album that never had a Viewer has no list of them.
  if (lists?.members === undefined) return undefined;
  const known = holdersOf(record, options);
  return {
    listed: new Set(Object.values(known)),
    removed: removedOf(record, { ...options, known }),
    isSomebodyUnknown:
      !lists.areNewest || listedDrives(record, options).some((key) => known[key] === undefined),
  };
}

/** The drives of the people in the album, without this phone's own. */
function listedDrives(record: ServingRecord, options: ServingAlbumOptions): string[] {
  const { lists, adminDrive, selfDrive } = options;
  // Lists that cannot be read take nobody off.
  const hasNoLists = lists?.members === undefined && lists?.viewers === undefined;
  const saved = hasNoLists ? Object.keys(record.holders ?? {}) : [];
  const people = [...(lists?.members ?? []), ...(lists?.viewers ?? [])];
  const listed = [adminDrive, ...people, ...saved];
  return [...new Set(listed)].filter((key): key is string => {
    return key !== undefined && key !== selfDrive;
  });
}

/** The holders to save with the album: of the drives listed now, and no others. */
export function holdersOf(record: ServingRecord, options: ServingAlbumOptions): SavedHolders {
  return Object.fromEntries(
    listedDrives(record, options).flatMap((key) => {
      const identity = options.identityOf(key) ?? record.holders?.[key];
      return identity === undefined ? [] : [[key, identity]];
    }),
  );
}

interface LeftDrivesOptions extends ServingAlbumOptions {
  /** The lists read before `lists`. */
  before: ServingLists | undefined;
}

/**
 * The drives to save as having left the album's lists: of removed people, and those replaced by another one. The
 * lists do not name them any more once their holder is back, and the photos on them may be on this phone only.
 */
export function leftDrivesOf(record: ServingRecord, options: LeftDrivesOptions): string[] {
  const { lists, before, selfDrive } = options;
  const { leftDrives = [], holders = {} } = record;
  if (lists?.members === undefined) return leftDrives;
  const stillListed = keysAmong([...listedDrives(record, options), selfDrive]);
  const ownDrives = ownDrivesOf(record, options);
  const wereListed = [
    ...Object.keys(holders),
    ...(before?.members ?? []),
    ...(before?.viewers ?? []),
  ];
  // Removed people come last: the list of them can be long, and must not push out drives that only this phone names.
  const removed = (lists.removed ?? []).map(({ key }) => key);
  const named = [...keysAmong([...wereListed, ...leftDrives, ...removed])];
  const left = named.filter((key) => !stillListed.has(key) && !ownDrives.has(key));
  return left.slice(0, MAX_LEFT_DRIVES);
}

interface PlaceOptions {
  /** Drive key to identity of the drives listed now. */
  holders: SavedHolders;
  /** Drives a Remove is taking off the lists. */
  going: readonly string[];
}

/** Whether `identity` holds a drive that stays in the album. */
export function hasPlace(options: PlaceOptions & { identity: string }): boolean {
  const { holders, going, identity } = options;
  return Object.keys(holders).some((key) => holders[key] === identity && !going.includes(key));
}

/** The saved holders whose drive turned out to be somebody else's, and who have no other place in the album. */
export function holdersReplaced(
  record: Pick<ServingRecord, "holders">,
  options: PlaceOptions,
): string[] {
  const { holders } = options;
  const replaced = Object.entries(record.holders ?? {}).flatMap(([key, identity]) => {
    const proven = holders[key];
    return proven === undefined || proven === identity ? [] : [identity];
  });
  return [...new Set(replaced)].filter((identity) => !hasPlace({ ...options, identity }));
}

function unknownHoldersOf(record: ServingRecord, options: ServingAlbumOptions): Set<string> {
  const known = holdersOf(record, options);
  return new Set(listedDrives(record, options).filter((key) => known[key] === undefined));
}

function sureStandingsIn(record: ServingRecord, options: ServingAlbumOptions): Standings {
  const standings = standingsIn(record);
  const { unsureYeses = [] } = record;
  const maybeOut = maybeOutOf(record, options);
  if (unsureYeses.length === 0 && maybeOut === undefined) return standings;
  const sure = Object.entries(standings).filter(([identity]) => {
    return !unsureYeses.includes(identity) && !maybeOut?.has(identity);
  });
  return Object.fromEntries(sure);
}

/** Of an album from v0.6.0, on the Admin's phone: what nothing ties together yet. */
interface Unnamed {
  /** Each was let in, and no drive is known to be theirs. */
  people: ReadonlySet<string>;
  /** The listed drives of which nothing tells whose they are. */
  drives: ReadonlySet<string>;
}

/**
 * Undefined when there is nobody like that, as in each album where the accepts saved whose drive it is (v1.1.0 on).
 * A Remove of somebody the phone could not name ends every yes to somebody it could not name either, as it could have
 * been theirs: those are `unknown` since, but were listed, or `removing` when their "out" is owed for an "in".
 */
function unnamedOf(record: ServingRecord, options: ServingAlbumOptions): Unnamed | undefined {
  if (record.areHoldersKnown || record.role !== "creator" || record.isPutAway) return undefined;
  // The lists read last do not name the drive of an accept that was just saved.
  const holders = { ...record.holders, ...holdersOf(record, options) };
  const named = new Set(Object.values(holders).map((each) => options.whose(each).person));
  const people = new Set(
    Object.entries(standingsIn(record)).flatMap(([identity, { name, wasListed }]) => {
      const { person } = options.whose(identity);
      const isSuspected =
        (name === "unknown" && wasListed) ||
        (name === "removing" && record.removals?.[identity] === undefined);
      const wasLetIn = name === "inAlbum" || isSuspected;
      return wasLetIn && !named.has(person) ? [person] : [];
    }),
  );
  if (people.size === 0) return undefined;
  const going = new Set(record.moveOwed);
  const drives = new Set(
    listedDrives(record, options).filter((key) => holders[key] === undefined && !going.has(key)),
  );
  return { people, drives };
}

/** People who may be the ones that left or were removed, as nothing tells whose drive went. */
export interface MaybeOut {
  has(identity: string): boolean;
}

/**
 * On the Admin's phone, until it knows whose each listed drive is: an album from v0.6.0 did not save that. Somebody
 * in the album whose drive nothing names is served as anybody, for as long as each such person can have one of the
 * listed drives that nothing names. Once there are more of them than of those drives, one of them is out: a drive was
 * taken off by a Leave or a Remove, and it names nobody. Which of them that was is not known, so none of them is
 * served. Undefined when all is clear.
 */
export function maybeOutOf(
  record: ServingRecord,
  options: ServingAlbumOptions,
): MaybeOut | undefined {
  const unnamed = unnamedOf(record, options);
  if (unnamed === undefined || unnamed.people.size <= unnamed.drives.size) return undefined;
  return { has: (identity) => unnamed.people.has(options.whose(identity).person) };
}

/**
 * The album as it is now, to be used at once. Finding the album of one core needs the drives of every
 * album but the people of one or two, so who is in it is worked out only when read.
 */
export function servingAlbumOf(record: ServingRecord, options: ServingAlbumOptions): ServingAlbum {
  let serving: AlbumServing | undefined;
  return {
    id: record.id,
    shareKey: record.shareKey,
    isPutAway: record.isPutAway === true,
    drives: drivesOf(record, options),
    ownDrives: ownDrivesOf(record, options),
    get provenDrives() {
      return provenDrivesOf(record, options);
    },
    get unknownHolders() {
      return unknownHoldersOf(record, options);
    },
    mayBringName(identity, { drive }) {
      // The yes of somebody blocked is ending.
      if (record.unsureYeses?.includes(identity)) return false;
      const unnamed = unnamedOf(record, options);
      if (!unnamed?.people.has(options.whose(identity).person)) return false;
      // Each entry on the keyring is sealed to one person, who cannot open the drive of their own without it.
      return unnamed.drives.has(drive) || drive === options.ownKeyring;
    },
    get serving() {
      serving ??= {
        areListsRead: options.lists !== undefined,
        admin: record.invite?.owner,
        standings: sureStandingsIn(record, options),
        whose: options.whose,
        phonesOf: options.phonesOf,
        ...(options.self === undefined ? {} : { self: options.self }),
      };
      return serving;
    },
  };
}

/** An ask the Admin accepted, while its album is not saved on this phone yet. */
export interface AcceptedAsk {
  code: string;
  /** The identity of the Admin who accepted. */
  owner: string;
  shareKey: string;
  keyring: string | undefined;
  /** This phone's own drive for the ask. */
  askDrive: string | undefined;
  /** The checked text of the helper's "in" note, when a helper brought the yes. */
  helperNote?: string;
}

function standingsByNote(text: string | undefined): Standings {
  if (text === undefined) return {};
  const [error, note] = parseNote(text);
  if (error || note.state !== "in") return {};
  const { identity, state: says, counter } = note;
  return tellPerson({}, { identity, news: { type: "noteHeard", payload: { says, counter } } });
}

interface JoiningAlbumOptions {
  saved: readonly ServingAlbum[];
  whose: AlbumServing["whose"];
  phonesOf?: AlbumServing["phonesOf"];
}

/** An album being joined: only the Admin who accepted is known to be in it, and the helper who brought the yes. */
export function joiningAlbumOf(ask: AcceptedAsk, options: JoiningAlbumOptions): ServingAlbum {
  const { code, owner, shareKey, keyring, askDrive, helperNote } = ask;
  // The answer names these drives, and must not open those of another album.
  const drives = new Set(
    [...keysAmong([shareKey, keyring, askDrive])].filter((key) => {
      return !options.saved.some((album) => album.drives.has(key));
    }),
  );
  const ownDrives = new Set(askDrive !== undefined && drives.has(askDrive) ? [askDrive] : []);
  return {
    id: `ask/${code}`,
    shareKey,
    isPutAway: false,
    isJoining: true,
    drives,
    ownDrives,
    provenDrives: ownDrives,
    unknownHolders: new Set(),
    serving: {
      areListsRead: true,
      admin: owner,
      standings: standingsByNote(helperNote),
      whose: options.whose,
      phonesOf: options.phonesOf,
    },
  };
}

/** What this device keeps for a person's computers. On the computer: the albums and friends it was given. On the phone: how far each computer is. */
import {
  type GivenAlbum,
  isHexKey,
  isTextJSON,
  MAX_KEPT_FRIENDS,
  type NamedPerson,
  readGivenAlbum,
  readIdentities,
  readNamedPeople,
} from "../membership/records";

/** At most so many albums of one person are kept in the file. */
export const MAX_GIVEN_ALBUMS = 1_000;

/** An album the phone's person left or deleted, until every computer of theirs heard so. */
export type GoneAlbum = { id: string; shareKey: string; heardBy: readonly string[] };

/** A number for each album, by computer and album id. At most MAX_GIVEN_ALBUMS of each computer. */
type CountsByComputer = Readonly<Record<string, Readonly<Record<string, number>>>>;

export type GivenAlbums = {
  /** Computer: the newest word of the phone about each album. */
  given: readonly GivenAlbum[];
  /** Phone: albums the computers must still let go. */
  gone: readonly GoneAlbum[];
  /** Phone: how many photos each computer lacks. */
  photosLeft: CountsByComputer;
  /** Phone: how many originals each computer does not fetch again. An album without any is not named. */
  notKept: CountsByComputer;
  /** Computer: the person's friends, for a new phone when theirs is lost. */
  friends: readonly NamedPerson[];
  /** Phone: friends the person took off their list. */
  friendsGone: readonly string[];
};

export const NO_GIVEN_ALBUMS: GivenAlbums = {
  given: [],
  gone: [],
  photosLeft: {},
  notKept: {},
  friends: [],
  friendsGone: [],
};

interface GivenOptions {
  album: GivenAlbum;
}

interface AlbumOptions {
  id: string;
}

interface GoneOptions extends AlbumOptions {
  shareKey: string;
}

/** With this word about the album in place of the one before. An album that came back has a new id and the same share key. */
export function withGiven(albums: GivenAlbums, options: GivenOptions): GivenAlbums {
  const { album } = options;
  const others = albums.given.filter(({ id, shareKey }) => {
    return id !== album.id && shareKey !== album.shareKey;
  });
  return { ...albums, given: [...others, album].slice(-MAX_GIVEN_ALBUMS) };
}

export function withoutGiven(albums: GivenAlbums, options: AlbumOptions): GivenAlbums {
  return { ...albums, given: albums.given.filter(({ id }) => id !== options.id) };
}

function withoutAlbum(counts: CountsByComputer, options: AlbumOptions): CountsByComputer {
  return Object.fromEntries(
    Object.entries(counts).map(([computer, { [options.id]: _gone, ...others }]) => {
      return [computer, others];
    }),
  );
}

/** The album is gone from the phone: its computers have to hear so. */
export function withGone(albums: GivenAlbums, options: GoneOptions): GivenAlbums {
  const { id, shareKey } = options;
  const others = albums.gone.filter((each) => each.id !== id);
  return {
    ...albums,
    gone: [...others, { id, shareKey, heardBy: [] }].slice(-MAX_GIVEN_ALBUMS),
    photosLeft: withoutAlbum(albums.photosLeft, { id }),
    notKept: withoutAlbum(albums.notKept, { id }),
  };
}

interface BackOptions {
  /** All that the phone has now. */
  albums: readonly GoneOptions[];
}

/** Forgets that an album was left once the phone has it again, also under another id. */
export function withBack(albums: GivenAlbums, options: BackOptions): GivenAlbums {
  const here = new Set(options.albums.flatMap(({ id, shareKey }) => [id, shareKey]));
  const gone = albums.gone.filter(({ id, shareKey }) => !here.has(id) && !here.has(shareKey));
  return gone.length === albums.gone.length ? albums : { ...albums, gone };
}

interface HeardOptions {
  id: string;
  by: string;
  /** All the person's computers: once each of them heard, nobody has to be told. */
  computers: readonly string[];
}

export function withGoneHeard(albums: GivenAlbums, options: HeardOptions): GivenAlbums {
  const { id, by, computers } = options;
  const gone = albums.gone.flatMap((each) => {
    if (each.id !== id) return [each];
    const heardBy = [...new Set([...each.heardBy, by])];
    return computers.every((computer) => heardBy.includes(computer)) ? [] : [{ ...each, heardBy }];
  });
  return { ...albums, gone };
}

interface WithLastOptions {
  id: string;
  count: number;
}

function withLast(
  counts: Readonly<Record<string, number>>,
  options: WithLastOptions,
): Record<string, number> {
  const last = [options.id, options.count] as const;
  return Object.fromEntries([...Object.entries(counts), last].slice(-MAX_GIVEN_ALBUMS));
}

interface CountOptions {
  computer: string;
  id: string;
  photosLeft: number;
  notKept?: number | undefined;
}

/** The counts said last stay: a stolen computer can name albums that do not exist. */
export function withCount(albums: GivenAlbums, options: CountOptions): GivenAlbums {
  const { computer, id, photosLeft, notKept } = options;
  const { [id]: leftBefore, ...left } = albums.photosLeft[computer] ?? {};
  const { [id]: notKeptBefore, ...others } = albums.notKept[computer] ?? {};
  if (leftBefore === photosLeft && notKeptBefore === notKept) return albums;
  const saidNotKept = notKept === undefined ? others : withLast(others, { id, count: notKept });
  return {
    ...albums,
    photosLeft: { ...albums.photosLeft, [computer]: withLast(left, { id, count: photosLeft }) },
    notKept: { ...albums.notKept, [computer]: saidNotKept },
  };
}

interface FriendsOptions {
  friends: readonly NamedPerson[];
  removed: readonly string[];
}

/**
 * With the friends the phone names now. One it does not name stays unless it says they were removed: a phone whose
 * list was damaged must not empty the only copy.
 */
export function withFriends(albums: GivenAlbums, options: FriendsOptions): GivenAlbums {
  const { friends, removed } = options;
  const settled = new Set([...removed, ...friends.map(({ identity }) => identity)]);
  const others = albums.friends.filter(({ identity }) => !settled.has(identity));
  const after = [...others, ...friends].slice(-MAX_KEPT_FRIENDS);
  const isSame = JSON.stringify(after) === JSON.stringify(albums.friends);
  return isSame ? albums : { ...albums, friends: after };
}

/** Without those who are friends again among the ones who are gone. */
export function withFriendsBack(
  albums: GivenAlbums,
  options: Pick<FriendsOptions, "friends">,
): GivenAlbums {
  const now = new Set(options.friends.map(({ identity }) => identity));
  const friendsGone = albums.friendsGone.filter((each) => !now.has(each));
  return friendsGone.length === albums.friendsGone.length ? albums : { ...albums, friendsGone };
}

interface FriendOptions {
  identity: string;
}

export function withFriendGone(albums: GivenAlbums, options: FriendOptions): GivenAlbums {
  const others = albums.friendsGone.filter((each) => each !== options.identity);
  return { ...albums, friendsGone: [...others, options.identity].slice(-MAX_KEPT_FRIENDS) };
}

function readGone(value: unknown): GoneAlbum[] {
  if (!isTextJSON(value) || !Array.isArray(value.heardBy)) return [];
  const { id, shareKey } = value;
  if (typeof id !== "string") return [];
  if (typeof shareKey !== "string" || !isHexKey(shareKey)) return [];
  const heardBy = value.heardBy.flatMap((each: unknown) => (typeof each === "string" ? each : []));
  return [{ id, shareKey, heardBy }];
}

function readCounts(value: unknown): Record<string, number> {
  if (!isTextJSON(value)) return {};
  const counts = Object.entries(value).flatMap(([id, count]) => {
    return typeof count === "number" ? [[id, count] as const] : [];
  });
  return Object.fromEntries(counts);
}

function readCountsByComputer(value: Record<string, unknown>): CountsByComputer {
  return Object.fromEntries(
    Object.entries(value).map(([computer, counts]) => [computer, readCounts(counts)]),
  );
}

/** The saved file; undefined when it has another shape. */
export function givenAlbumsFromJson(parsed: unknown): GivenAlbums | undefined {
  if (!isTextJSON(parsed) || parsed.version !== 1) return undefined;
  const { given, gone, photosLeft, notKept } = parsed;
  if (!Array.isArray(given) || !Array.isArray(gone)) return undefined;
  if (!isTextJSON(photosLeft)) return undefined;
  return {
    given: given.flatMap((each: unknown) => readGivenAlbum(each) ?? []),
    gone: gone.flatMap(readGone),
    photosLeft: readCountsByComputer(photosLeft),
    notKept: isTextJSON(notKept) ? readCountsByComputer(notKept) : {},
    friends: readNamedPeople(parsed.friends),
    friendsGone: readIdentities(parsed.friendsGone),
  };
}

export function givenAlbumsToJson(albums: GivenAlbums): unknown {
  return { version: 1, ...albums };
}

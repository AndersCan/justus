/**
 * What a helper keeps for the Admins it helps: the card of each, the albums it
 * takes asks for, and the asks themselves. Pure: every change gives a new
 * value, and a refused one gives back the same. Decision in docs/adr/0007-helper.md.
 */
import type { DriveStore } from "../ports/drive-store";
import { readAsk, readCard } from "./letters";
import {
  type Asker,
  type HelpedAlbum,
  isHexKey,
  isTextJSON,
  MAX_ASKERS,
  MAX_HELPED_ALBUMS,
  parseAll,
  parseSigned,
  readHelpedAlbum,
  type Signed,
} from "./records";

/** The most asks kept for one code of one Admin: a link that got around must not take every place. */
export const MAX_ASKS_PER_CODE = 50;
/** The most asks kept for one Admin: another Admin's links must not take every place either. */
export const MAX_ASKS_PER_ADMIN = 100;
/** How long an ask waits for its answer. */
export const ASK_KEPT_MS = 30 * 24 * 60 * 60_000;

/** An ask on its way to the Admin `owner`. Everything but `keptAt` and `album` is also in the signed text. */
export type KeptAsk = {
  owner: string;
  album: string;
  code: string;
  /** The asker. */
  identity: string;
  askedAt: number;
  /** When it came here, by this device's clock. */
  keptAt: number;
  ask: Signed;
};

/** `albums` is all the Admin named, also one this device is not in yet: when an album moves, it can hear of it here first. */
export type HelpedAdmin = { card: Signed; albums: readonly HelpedAlbum[] };

export type Helping = {
  /** By the Admin's identity. */
  admins: Readonly<Record<string, HelpedAdmin>>;
  asks: readonly KeptAsk[];
};

export const NOT_HELPING: Helping = { admins: {}, asks: [] };

interface TakeHelpOptions {
  /** The proven identity `help` came from. */
  owner: string;
  /** This device's identity. */
  helper: string;
  card: Signed;
  /** Every album it names. */
  albums: readonly HelpedAlbum[];
  verify: DriveStore["verifyIdentity"];
}

interface TakeAskOptions extends InOptions {
  ask: Signed;
  /** The proven identity it came from. */
  sender: string;
  now: number;
  verify: DriveStore["verifyIdentity"];
}

/** An album by the discovery key of its share key, and its Admin. */
export interface AlbumOfAdmin {
  owner: string;
  album: string;
}

interface InOptions {
  /** This device is a Collaborator in the album, and `owner` its Admin. */
  isIn: (options: AlbumOfAdmin) => boolean;
}

interface KeepCurrentOptions extends InOptions {
  now: number;
  /** This device has an album of this Admin. */
  hasAlbumOf: (owner: string) => boolean;
}

interface OwnerOptions {
  owner: string;
}

/** The helping with `owner` as they say it is now. An album they no longer name takes its asks along; a code they changed does not, since its askers still wait for an answer. */
export function takeHelp(state: Helping, options: TakeHelpOptions): Helping {
  const { owner, helper, card, albums, verify } = options;
  if (readCard(card, { from: owner, helper, verify }) === undefined) return state;
  const { [owner]: before, ...others } = state.admins;
  if (before === undefined && albums.length === 0) return state;
  const named = new Set(albums.map(({ album }) => album));
  return {
    admins: albums.length > 0 ? { ...others, [owner]: { card, albums } } : others,
    asks: state.asks.filter((kept) => kept.owner !== owner || named.has(kept.album)),
  };
}

interface RoomOptions extends OwnerOptions {
  code: string;
}

/** The asks with a place for one more through `code` of `owner`; undefined when there is none. When full, the oldest ask through a code its Admin no longer names makes way: a new link must work after an old one was flooded. */
function withRoom(state: Helping, options: RoomOptions): readonly KeptAsk[] | undefined {
  const { owner, code } = options;
  const { admins, asks } = state;
  const ofAdmin = asks.filter((kept) => kept.owner === owner);
  if (ofAdmin.filter((kept) => kept.code === code).length >= MAX_ASKS_PER_CODE) return undefined;
  const crowd = ofAdmin.length >= MAX_ASKS_PER_ADMIN ? ofAdmin : asks;
  if (crowd === asks && asks.length < MAX_ASKERS) return asks;
  const old = crowd.find((kept) => {
    return !admins[kept.owner]?.albums.some((each) => each.code === kept.code);
  });
  return old && asks.filter((kept) => kept !== old);
}

/** The helping with this ask kept, or without the one it takes back. An ask that is not for a helped Admin, not from its signer, not newer, or over a cap changes nothing. */
export function takeAsk(state: Helping, options: TakeAskOptions): Helping {
  const { ask, sender, now, verify, isIn } = options;
  const said = readAsk(ask, { verify });
  if (said === undefined || said.from !== sender) return state;
  const { to: owner, code, askedAt } = said;
  function isSame(kept: KeptAsk): boolean {
    return kept.owner === owner && kept.code === code && kept.identity === sender;
  }
  const before = state.asks.find(isSame);
  const others = state.asks.filter((kept) => !isSame(kept));
  if (said.sealedKey === undefined) {
    const isTakenBack = before !== undefined && askedAt >= before.askedAt;
    return isTakenBack ? { ...state, asks: others } : state;
  }
  const helped = state.admins[owner]?.albums.find((each) => {
    return each.code === code && isIn({ owner, album: each.album });
  });
  if (helped === undefined) return state;
  if (before !== undefined && askedAt <= before.askedAt) return state;
  const room = withRoom({ ...state, asks: others }, { owner, code });
  if (room === undefined) return state;
  const { album } = helped;
  const kept = { owner, album, code, identity: sender, askedAt, keptAt: now, ask };
  return { ...state, asks: [...room, kept] };
}

/** The helping without the Admins this device shares no album with, the asks for an album it is out of, and those that waited too long. The same value when nothing ends. */
export function keepCurrent(state: Helping, options: KeepCurrentOptions): Helping {
  const { now, isIn, hasAlbumOf } = options;
  const asks = state.asks.filter((kept) => isIn(kept) && now - kept.keptAt < ASK_KEPT_MS);
  const before = Object.entries(state.admins);
  const admins = before.filter(([owner]) => hasAlbumOf(owner));
  const isSame = asks.length === state.asks.length && admins.length === before.length;
  return isSame ? state : { admins: Object.fromEntries(admins), asks };
}

/** Everybody whose ask waits for `owner`, for `askers`. */
export function askersFor(state: Helping, options: OwnerOptions): Asker[] {
  const mine = state.asks.filter((kept) => kept.owner === options.owner);
  return mine.map(({ code, identity }) => ({ code, identity }));
}

/** The asks that wait for `owner`. */
export function asksFor(state: Helping, options: OwnerOptions): Signed[] {
  return state.asks.filter((kept) => kept.owner === options.owner).map(({ ask }) => ask);
}

/** Each Admin with the albums of theirs that this device is in now. */
function helpedNow(state: Helping, options: InOptions): HelpedAdmin[] {
  return Object.entries(state.admins).map(([owner, { card, albums }]) => {
    return { card, albums: albums.filter(({ album }) => options.isIn({ owner, album })) };
  });
}

interface CardsOptions extends InOptions {
  isWanted: (code: string) => boolean;
}

/** The card of every Admin who says a link with a wanted code is theirs; a link that is off shows none. Nothing here tells whose code it is. The asker does: its link names the Admin. */
export function cardsFor(state: Helping, options: CardsOptions): Signed[] {
  const { isWanted, isIn } = options;
  return helpedNow(state, { isIn }).flatMap(({ card, albums }) => {
    return albums.some(({ code }) => isWanted(code)) ? [card] : [];
  });
}

/** The codes whose invite topic this device is on: those of the links now, and those with an ask that waits. */
export function codesServed(state: Helping, options: InOptions): Set<string> {
  const now = helpedNow(state, options).flatMap(({ albums }) => albums);
  return new Set([...now, ...state.asks].map(({ code }) => code));
}

export function helpingToJson(state: Helping): unknown {
  return { version: 1, ...state };
}

type Fields = { [field: string]: unknown };

/** The key in lower case, as every key in here is, so that a file changed by hand cannot name somebody twice. */
function isKey(value: unknown): value is string {
  return typeof value === "string" && isHexKey(value) && value === value.toLowerCase();
}

function isTime(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function readKeptAsk(raw: Fields): KeptAsk | undefined {
  const { owner, album, code, identity, askedAt, keptAt } = raw;
  const ask = parseSigned(raw.ask);
  if (!isKey(owner) || !isKey(album)) return undefined;
  if (!isKey(code) || !isKey(identity)) return undefined;
  if (!isTime(askedAt) || !isTime(keptAt)) return undefined;
  if (ask === undefined) return undefined;
  return { owner, album, code, identity, askedAt, keptAt, ask };
}

/** The helping in the parsed file, or undefined when it is not one this version wrote. */
export function helpingFromJson(parsed: unknown): Helping | undefined {
  if (!isTextJSON(parsed) || parsed.version !== 1) return undefined;
  if (!isTextJSON(parsed.admins)) return undefined;
  const asks = parseAll(parsed.asks, { most: MAX_ASKERS, read: readKeptAsk });
  if (asks === undefined) return undefined;
  const admins: Record<string, HelpedAdmin> = {};
  for (const [owner, raw] of Object.entries(parsed.admins)) {
    if (!isKey(owner) || !isTextJSON(raw)) return undefined;
    const card = parseSigned(raw.card);
    const albums = parseAll(raw.albums, { most: MAX_HELPED_ALBUMS, read: readHelpedAlbum });
    if (card === undefined || albums === undefined) return undefined;
    admins[owner] = { card, albums };
  }
  return { admins, asks };
}

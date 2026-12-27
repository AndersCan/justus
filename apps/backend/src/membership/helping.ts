/**
 * What a helper keeps for the Admins it helps: the card of each, the albums it
 * takes asks for, the asks, and the letters that answer them. Pure: every change gives a new
 * value, and a refused one gives back the same. Decision in docs/adr/0007-helper.md.
 */
import { parseNote } from "../albums/membership-note";
import type { DriveStore } from "../ports/drive-store";
import { isOlderLetter, type LetterText, readAsk, readCard, readLetter } from "./letters";
import {
  type Asker,
  type HelpedAlbum,
  isHexKey,
  isTextJSON,
  MAX_ASKERS,
  MAX_HELPED_ALBUMS,
  type OverAsk,
  parseAll,
  parseSigned,
  readHelpedAlbum,
  type Signed,
} from "./records";

/** The most asks kept for one code of one Admin: a link that got around must not take every place. */
export const MAX_ASKS_PER_CODE = 50;
/** The most asks kept for one Admin: another Admin's links must not take every place either. */
export const MAX_ASKS_PER_ADMIN = 100;
/** How long an ask waits for its answer, and then a No or a link-off for its asker. */
export const ASK_KEPT_MS = 30 * 24 * 60 * 60_000;
/** How long after the Admin signed it a yes can be collected. A device nobody can reach does not hear of a Remove, and lets the person in until then. */
export const YES_KEPT_MS = 2 * 24 * 60 * 60_000;

/** The versions of the album's drives this device had whole when it looked for what an asker needs. The Admin compares them with its own: a word of before is no word about what they added since. */
export type HeldVersions = { listsVersion: number; keyringVersion?: number };

/** The Admin's answer to a kept ask. */
export type KeptLetter = {
  signed: Signed;
  answeredAt: number;
  /** When it came here, by this device's clock. */
  keptAt: number;
  isYes: boolean;
  /** The counter of the asker's "in" note in a yes. */
  noteCounter?: number;
  /** Set on a yes while this device has all its asker needs, so it hands the letter to them and tells the Admin. */
  held?: HeldVersions;
};

/** An ask on its way to the Admin `owner`. Everything but `keptAt`, `album` and `letter` is also in the signed text. */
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
  letter?: KeptLetter;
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
  /** The asks it says are over. */
  over?: readonly OverAsk[];
  verify: DriveStore["verifyIdentity"];
}

interface TakeAskOptions extends InOptions {
  ask: Signed;
  /** The proven identity it came from. */
  sender: string;
  now: number;
  verify: DriveStore["verifyIdentity"];
}

interface TakeLetterOptions {
  letter: Signed;
  /** The proven identity it came from: the Admin. */
  sender: string;
  now: number;
  verify: DriveStore["verifyIdentity"];
}

interface MarkHeldOptions {
  /** The signature of the letter. */
  signature: string;
  held: HeldVersions | undefined;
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
  /** The counter of the Admin's newest note on this person when it says they are out of the album. */
  outCounterOf: (kept: KeptAsk) => number | undefined;
}

interface OwnerOptions {
  owner: string;
}

/** The helping with `owner` as they say it is now. An ask they say is over goes, and an album they no longer name takes its asks along; a code they changed does not, since its askers still wait for an answer. */
export function takeHelp(state: Helping, options: TakeHelpOptions): Helping {
  const { owner, helper, card, albums, over = [], verify } = options;
  if (readCard(card, { from: owner, helper, verify }) === undefined) return state;
  const { [owner]: before, ...others } = state.admins;
  if (before === undefined && albums.length === 0) return state;
  const named = new Set(albums.map(({ album }) => album));
  function isOver(kept: KeptAsk): boolean {
    return over.some((each) => {
      const isTheirs = each.identity === kept.identity && each.code === kept.code;
      return isTheirs && each.askedAt === kept.askedAt;
    });
  }
  return {
    admins: albums.length > 0 ? { ...others, [owner]: { card, albums } } : others,
    asks: state.asks.filter((kept) => {
      return kept.owner !== owner || (named.has(kept.album) && !isOver(kept));
    }),
  };
}

interface RoomOptions extends OwnerOptions {
  code: string;
}

/** The places one more ask through `code` of `owner` has to fit in: the full ones only, the smallest first. */
function fullCrowd(state: Helping, options: RoomOptions): readonly KeptAsk[] | undefined {
  const ofAdmin = state.asks.filter((kept) => kept.owner === options.owner);
  const ofCode = ofAdmin.filter((kept) => kept.code === options.code);
  if (ofCode.length >= MAX_ASKS_PER_CODE) return ofCode;
  if (ofAdmin.length >= MAX_ASKS_PER_ADMIN) return ofAdmin;
  return state.asks.length >= MAX_ASKERS ? state.asks : undefined;
}

/** The asks with a place for one more through `code` of `owner`; undefined when there is none. When full, the oldest No or link-off makes way, and then the oldest unanswered ask through a code its Admin no longer names: a link must work after another one was flooded. A yes stays: its asker is in the album, and nobody else can tell them. */
function withRoom(state: Helping, options: RoomOptions): readonly KeptAsk[] | undefined {
  const { admins, asks } = state;
  const crowd = fullCrowd(state, options);
  if (crowd === undefined) return asks;
  function isNamed({ owner, code }: KeptAsk): boolean {
    return admins[owner]?.albums.some((each) => each.code === code) ?? false;
  }
  const refused = crowd.find(({ letter }) => letter?.isYes === false);
  const old = refused ?? crowd.find((kept) => kept.letter === undefined && !isNamed(kept));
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

function noteCounterOf(letter: LetterText): number | undefined {
  const { answer } = letter;
  if (answer.answer !== "accepted") return undefined;
  const [error, note] = parseNote(answer.note);
  return error || note.identity !== letter.to || note.state !== "in" ? undefined : note.counter;
}

/** The helping with this letter beside the ask it answers, in place of an older one. A yes that is too old to hand on ends its ask: the Admin has nothing more to send for it. Any other letter changes nothing. */
export function takeLetter(state: Helping, options: TakeLetterOptions): Helping {
  const { letter, sender, now, verify } = options;
  const said = readLetter(letter, { from: sender, verify });
  if (said === undefined) return state;
  const { to: identity, askedAt, answeredAt, answer } = said;
  const answered = state.asks.find((kept) => {
    const isSame = kept.owner === sender && kept.identity === identity;
    return isSame && kept.code === answer.code && kept.askedAt === askedAt;
  });
  if (answered === undefined) return state;
  const before = answered.letter;
  const isHere = before?.signed.signature === letter.signature;
  if (isHere) return state;
  if (before && isOlderLetter(said, { than: { askedAt, answeredAt: before.answeredAt } })) {
    return state;
  }
  const isYes = answer.answer === "accepted";
  if (isYes && now - answeredAt >= YES_KEPT_MS) {
    return { ...state, asks: state.asks.filter((kept) => kept !== answered) };
  }
  const noteCounter = noteCounterOf(said);
  const counted = noteCounter === undefined ? {} : { noteCounter };
  const after = {
    ...answered,
    letter: { signed: letter, answeredAt, keptAt: now, isYes, ...counted },
  };
  return { ...state, asks: state.asks.map((kept) => (kept === answered ? after : kept)) };
}

/** What this device has whole of an album, read once for all the letters about it. */
export interface AlbumHere {
  shareKey: string;
  /** The drives the lists name; none while a part of the lists is not here. */
  listed: ReadonlySet<string>;
  /** The version of the lists' drive that was read. */
  listsVersion: number;
  /** None for a plain album. `identities`: whose entries are here; none while any entry is not. */
  keyring?: { key: string; identities: ReadonlySet<string>; version: number };
}

/** The versions that let the asker of a yes in with the Admin's phone off; undefined when a part is not here, and the asker would wait for that phone. */
export function heldFor(letter: LetterText, here: AlbumHere): HeldVersions | undefined {
  const { answer, key, to } = letter;
  const { listsVersion, keyring } = here;
  if (answer.answer !== "accepted" || answer.shareKey.toLowerCase() !== here.shareKey) {
    return undefined;
  }
  if (!here.listed.has(key)) return undefined;
  if (answer.keyring === undefined) return { listsVersion };
  if (keyring?.key !== answer.keyring.toLowerCase()) return undefined;
  return keyring.identities.has(to) ? { listsVersion, keyringVersion: keyring.version } : undefined;
}

/** Whether this letter can go to its asker. A No and a link that is off need nothing but the letter itself. */
export function isHandedOn(letter: KeptLetter): boolean {
  return !letter.isYes || letter.held !== undefined;
}

export function isSameHeld(
  one: HeldVersions | undefined,
  other: HeldVersions | undefined,
): boolean {
  if (one === undefined || other === undefined) return one === other;
  return one.listsVersion === other.listsVersion && one.keyringVersion === other.keyringVersion;
}

/** The helping with what this device has for this letter. The same value when it said so already, or the letter is not here any more. */
export function markHeld(state: Helping, options: MarkHeldOptions): Helping {
  const { signature, held } = options;
  const marked = state.asks.find(({ letter }) => letter?.signed.signature === signature);
  if (marked?.letter === undefined || isSameHeld(marked.letter.held, held)) return state;
  const { held: _before, ...letter } = marked.letter;
  const after = { ...marked, letter: held === undefined ? letter : { ...letter, held } };
  return { ...state, asks: state.asks.map((kept) => (kept === marked ? after : kept)) };
}

interface OutOptions {
  outCounter: number | undefined;
}

/** Whether the Admin took the asker of this yes out since: their note in it is not newer than the "out". */
function isYesOver(letter: KeptLetter, options: OutOptions): boolean {
  const { outCounter } = options;
  if (!letter.isYes || outCounter === undefined) return false;
  return letter.noteCounter === undefined || letter.noteCounter <= outCounter;
}

interface ArrivedOptions {
  album: string;
  /** Somebody who is in the album now. */
  identity: string;
}

/** The helping without what this person asked for the album they are in now, and its answer. A guest who never says so would keep a place for 30 days, and a link with many guests would be full of them. */
export function dropArrived(state: Helping, options: ArrivedOptions): Helping {
  const { album, identity } = options;
  const asks = state.asks.filter((kept) => kept.album !== album || kept.identity !== identity);
  return asks.length === state.asks.length ? state : { ...state, asks };
}

interface AgeOptions {
  now: number;
}

/** Whether this ask, or its answer, waited too long. */
function isTooOld(kept: KeptAsk, options: AgeOptions): boolean {
  const { keptAt, letter } = kept;
  const { now } = options;
  if (letter === undefined) return now - keptAt >= ASK_KEPT_MS;
  // By the Admin's clock, but no longer than from when it came here: their clock can run ahead.
  if (letter.isYes) return now - Math.min(letter.answeredAt, letter.keptAt) >= YES_KEPT_MS;
  // This one has the whole time too: the ask can be old already when it comes.
  return now - letter.keptAt >= ASK_KEPT_MS;
}

/** A yes that came later than it is now, as this device's clock was put back, counts as come now: it would stay for as long as the clock was ahead. */
function withoutFutureYes(kept: KeptAsk, options: AgeOptions): KeptAsk {
  const { now } = options;
  const { letter } = kept;
  const isAhead = letter?.isYes === true && letter.keptAt > now;
  return isAhead ? { ...kept, letter: { ...letter, keptAt: now } } : kept;
}

/** The helping without the Admins this device shares no album with, the asks for an album it is out of, those that waited too long and each yes to somebody removed since. The same value when nothing ends. */
export function keepCurrent(state: Helping, options: KeepCurrentOptions): Helping {
  const { now, isIn, outCounterOf, hasAlbumOf } = options;
  const timed = state.asks.map((kept) => withoutFutureYes(kept, { now }));
  const asks = timed.filter((kept) => {
    const { letter } = kept;
    const isOver = letter && isYesOver(letter, { outCounter: outCounterOf(kept) });
    return isIn(kept) && !isOver && !isTooOld(kept, { now });
  });
  const before = Object.entries(state.admins);
  const admins = before.filter(([owner]) => hasAlbumOf(owner));
  const isSameAsks =
    asks.length === state.asks.length && asks.every((kept, at) => kept === state.asks[at]);
  const isSame = isSameAsks && admins.length === before.length;
  return isSame ? state : { admins: Object.fromEntries(admins), asks };
}

/** Everybody whose ask waits for `owner`, for `askers`. */
export function askersFor(state: Helping, options: OwnerOptions): Asker[] {
  const mine = state.asks.filter((kept) => kept.owner === options.owner);
  return mine.map(({ code, identity, letter }) => {
    if (letter === undefined || !isHandedOn(letter)) return { code, identity };
    return { code, identity, kept: letter.signed.signature, ...letter.held };
  });
}

interface AskerOptions {
  identity: string;
}

/** The letters this device can hand to `identity` now, with the code each answers. */
export function lettersFor(
  state: Helping,
  options: AskerOptions,
): { code: string; signed: Signed }[] {
  return state.asks.flatMap(({ code, identity, letter }) => {
    const isTheirs = identity === options.identity && letter !== undefined && isHandedOn(letter);
    return isTheirs ? [{ code, signed: letter.signed }] : [];
  });
}

/** Each yes, with what it needs checked again whenever the album changes. */
export function yesLetters(state: Helping): (KeptAsk & { letter: KeptLetter })[] {
  return state.asks.flatMap((kept) =>
    kept.letter?.isYes ? [{ ...kept, letter: kept.letter }] : [],
  );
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

/** The versions in a saved letter or in an entry of `askers`, or undefined when there are none. */
export function readHeld(raw: unknown): HeldVersions | undefined {
  if (!isTextJSON(raw)) return undefined;
  const { listsVersion, keyringVersion } = raw;
  if (!isTime(listsVersion)) return undefined;
  if (keyringVersion === undefined) return { listsVersion };
  return isTime(keyringVersion) ? { listsVersion, keyringVersion } : undefined;
}

function readKeptLetter(raw: unknown): KeptLetter | undefined {
  if (!isTextJSON(raw)) return undefined;
  const { answeredAt, keptAt, isYes, noteCounter } = raw;
  const signed = parseSigned(raw.signed);
  if (signed === undefined || !isTime(answeredAt) || !isTime(keptAt)) return undefined;
  if (typeof isYes !== "boolean") return undefined;
  // Without it a yes only counts as older than it is, and without `held` the next look finds it again.
  const counted = isTime(noteCounter) ? { noteCounter } : {};
  const held = readHeld(raw.held);
  return { signed, answeredAt, keptAt, isYes, ...counted, ...(held && { held }) };
}

function readKeptAsk(raw: Fields): KeptAsk | undefined {
  const { owner, album, code, identity, askedAt, keptAt } = raw;
  const ask = parseSigned(raw.ask);
  if (!isKey(owner) || !isKey(album)) return undefined;
  if (!isKey(code) || !isKey(identity)) return undefined;
  if (!isTime(askedAt) || !isTime(keptAt)) return undefined;
  if (ask === undefined) return undefined;
  const kept = { owner, album, code, identity, askedAt, keptAt, ask };
  if (raw.letter === undefined) return kept;
  const letter = readKeptLetter(raw.letter);
  return letter && { ...kept, letter };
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

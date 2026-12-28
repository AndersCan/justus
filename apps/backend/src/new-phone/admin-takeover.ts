/**
 * A new phone in the Admin's place, as each album's record has it: which words about the Admin's drive this
 * device heard, whom it followed, and what it knew before, so that a no puts that back. Pure. Decision in
 * docs/adr/0011-a-lost-phone.md, rules 10 to 12.
 */
import type { VerifyOptions } from "../devices/device-texts";
import { type MembershipNote, newerNote } from "../albums/membership-note";
import { isHexKey, isTextJSON, parseSigned } from "../membership/records";
import { type AdminDriveText, type AdminWord, readAdminDrive } from "./admin-drive";

/** Of one album. */
export const MAX_ADMIN_WORDS = 16;

/** What of an album's record comes from its Admin, or is only there on the Admin's phone. */
const ADMIN_FIELDS = [
  "name",
  "role",
  "driveKey",
  "pending",
  "keyring",
  "keyEntries",
  "invite",
  "adminChain",
  "earlier",
  "earlierAdmins",
  "leftDrives",
  "notes",
  "formerKeyNotes",
  "standings",
  "holders",
  "notice",
  "keptUntil",
  "joinedUpTo",
  "whoJoined",
  "askPutAway",
  "answers",
  "declinedAsks",
  "declines",
  "removals",
  "unknownRemovals",
  "outOwed",
  "moveOwed",
  "retiredInvites",
  "retiredWhy",
  "dismissedFlags",
  "putAwayAsks",
  "heldAsks",
  "invited",
  "offerOwed",
  "invitedRoles",
  "declinedFriends",
  "whoLeft",
  "ofPerson",
  "givenAs",
  "personDrive",
  "endsAt",
] as const;

type AdminField = (typeof ADMIN_FIELDS)[number];
type AlbumRecord = { [Field in AdminField]?: unknown };
/** What a device knew of an album before it followed a new phone. */
export type KnownBefore<Album extends AlbumRecord> = Partial<Pick<Album, AdminField>>;

export type Takeover<Before> = {
  word: AdminWord;
  before: Before;
  /**
   * On the new phone: the drives of everybody it read on the old phone's lists. Who is not on its own any more was
   * taken off. Who is on its own and not here has the role this phone gave them.
   */
  seen?: readonly string[];
};

type Notes = Readonly<Record<string, MembershipNote>>;
type Said = Pick<AdminDriveText, "phone" | "old">;

interface FollowedOptions {
  /** Whether this device takes the new phone for the old one's person. */
  isFollowed(said: Said): boolean;
}

interface DriveOptions extends FollowedOptions {
  /** The drive this device reads the lists from now. */
  drive: string;
}

interface WordOptions extends FollowedOptions {
  word: AdminWord;
}

/** The part of the record that a new phone in the Admin's place changes. */
export function knownBefore<Album extends AlbumRecord>(record: Album): KnownBefore<Album> {
  return ADMIN_FIELDS.reduce<KnownBefore<Album>>((known, field) => {
    return record[field] === undefined ? known : { ...known, [field]: record[field] };
  }, {});
}

/** To be set on the record: what was not there before is taken off again. */
export function putBack<Album extends AlbumRecord>(before: KnownBefore<Album>): KnownBefore<Album> {
  const none = Object.fromEntries(ADMIN_FIELDS.map((field) => [field, undefined]));
  return { ...none, ...before };
}

/** The same list when the word is known. Of too many, those of phones nobody follows go first. */
export function withWord(words: readonly AdminWord[], options: WordOptions): readonly AdminWord[] {
  const { word, isFollowed } = options;
  if (words.some(({ signed }) => signed.text === word.signed.text)) return words;
  const all = [...words, word];
  if (all.length <= MAX_ADMIN_WORDS) return all;
  const dropped = all.find(({ said }) => !isFollowed(said)) ?? word;
  return all.filter((each) => each !== dropped);
}

/** The word to follow now. One phone can have said two things: the one that others go on from counts. */
export function nextWord(
  words: readonly AdminWord[],
  options: DriveOptions,
): AdminWord | undefined {
  const { drive, isFollowed } = options;
  const next = words.filter(({ said }) => said.from === drive && isFollowed(said));
  function isGoneOnFrom(word: AdminWord): boolean {
    return words.some((each) => each.said.from === word.said.drive && isFollowed(each.said));
  }
  return next.find(isGoneOnFrom) ?? next[0];
}

/** The word by which the lists came to be on this drive, when nobody follows the phone that said so (any more). */
export function refusedWord(
  words: readonly AdminWord[],
  options: DriveOptions,
): AdminWord | undefined {
  const { drive, isFollowed } = options;
  return words.find(({ said }) => said.drive === drive && !isFollowed(said));
}

interface AfterNo<Before> {
  /** The first of the phones that were refused, and what was known before it. */
  refused: Takeover<Before>;
  /** Those before it. */
  left: readonly Takeover<Before>[];
}

/** Undefined while every phone that was followed still is. Whoever followed a refused one goes with it. */
export function afterNo<Before>(
  takeovers: readonly Takeover<Before>[],
  options: FollowedOptions,
): AfterNo<Before> | undefined {
  const at = takeovers.findIndex(({ word }) => !options.isFollowed(word.said));
  const refused = takeovers[at];
  return refused && { refused, left: takeovers.slice(0, at) };
}

interface BeforeOptions extends Partial<FollowedOptions> {
  words?: readonly AdminWord[];
}

/**
 * The Admin's phones before this one: an "out" of theirs still stands. A device that came to the album after a
 * phone was lost knows the first ones only by the words about them.
 */
export function adminsBefore(
  takeovers: readonly Takeover<unknown>[] = [],
  options: BeforeOptions = {},
): string[] {
  const { words = [], isFollowed = () => false } = options;
  const admins = takeovers.map(({ word }) => word.said.old);
  const followed = words.filter(({ said }) => isFollowed(said));
  const seen = new Set<string>();
  let first: AdminDriveText | undefined = takeovers[0]?.word.said;
  while (first !== undefined && !seen.has(first.from)) {
    const { from, old }: AdminDriveText = first;
    seen.add(from);
    first = followed.find(({ said }) => said.drive === from && said.phone === old)?.said;
    if (first !== undefined) admins.unshift(first.old);
  }
  return admins;
}

interface OutOptions extends BeforeOptions {
  note: MembershipNote;
  /** Whether that phone signed the note. */
  isBy(admin: string): boolean;
}

/** An "out" of the old Admin that came after this device followed the new one: it has to stand after a no as well. */
export function withOutBefore<Before extends { notes?: Notes }>(
  takeovers: readonly Takeover<Before>[],
  options: OutOptions,
): readonly Takeover<Before>[] {
  const { note, isBy } = options;
  return takeovers.map((takeover, index) => {
    const { before } = takeover;
    const known = before.notes?.[note.identity];
    const isTheirs = adminsBefore(takeovers.slice(0, index + 1), options).some(isBy);
    const isNews = known === undefined || newerNote(known, note) === note;
    if (!isTheirs || !isNews) return takeover;
    const notes = { ...before.notes, [note.identity]: note };
    return { ...takeover, before: { ...before, notes } };
  });
}

interface ReadOptions<Before> extends VerifyOptions {
  readBefore(raw: { [field: string]: unknown }): Before | undefined;
}

/** From the saved record. Without one of them the later ones cannot be taken back either, so they go too. */
export function readTakeovers<Before>(
  raw: unknown,
  options: ReadOptions<Before>,
): Takeover<Before>[] {
  if (!Array.isArray(raw)) return [];
  const read = raw.map((each: unknown): Takeover<Before> | undefined => {
    if (!isTextJSON(each) || !isTextJSON(each.before)) return undefined;
    const [word] = readWords([each.word], options);
    const before = options.readBefore(each.before);
    if (word === undefined || before === undefined) return undefined;
    if (!Array.isArray(each.seen)) return { word, before };
    const seen = each.seen.filter((key): key is string => typeof key === "string" && isHexKey(key));
    return { word, before, seen };
  });
  const end = read.indexOf(undefined);
  const whole = end === -1 ? read : read.slice(0, end);
  return whole.flatMap((takeover) => takeover ?? []);
}

/** From the saved record. */
export function readWords(raw: unknown, options: VerifyOptions): AdminWord[] {
  if (!Array.isArray(raw)) return [];
  const { verify } = options;
  const first: unknown[] = raw.slice(0, MAX_ADMIN_WORDS);
  return first.flatMap((each: unknown) => {
    const signed = isTextJSON(each) ? parseSigned(each.signed) : undefined;
    return (signed && readAdminDrive(signed, { verify })) ?? [];
  });
}

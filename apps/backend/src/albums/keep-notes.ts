/**
 * Which membership notes a phone keeps, hands on and writes. Pure rules: the
 * album's record holds the notes, and the caller saves, signs and sends.
 * On the wire a note's `album` is the discovery key of the share key, so a
 * note never gives the share key to a phone that does not have it.
 * Every key here is 64 lower-case hex.
 */
import type { IdentityProof, OpenResult } from "../ports/drive-store";
import { MAX_KNOWN_PEOPLE } from "./album-standings";
import {
  checkNote,
  type MembershipClaim,
  type MembershipNote,
  newerNote,
  nextCounter,
  readNote,
} from "./membership-note";

/** The newest note this phone has about each person of one album, by identity key. */
export type SavedNotes = Readonly<Record<string, MembershipNote>>;

/** The parts of an album the rules need. */
export type NoteAlbum = {
  shareKey: string;
  /** Identity key of the Admin now. Missing when this phone does not know it. */
  admin?: string;
  /** The Admin's phones before, when a new one took the place of a lost one: their "out" notes still stand. */
  adminsBefore?: readonly string[];
  notes: SavedNotes;
};

type Verify = (proof: IdentityProof) => boolean;
type DiscoveryKeyOf = (key: string) => string;

interface SavedNotesOptions {
  shareKey: string;
}

interface NewsOptions {
  known: MembershipNote | undefined;
  isByAdminNow: (note: MembershipNote) => boolean;
  /** Signed by one of the Admin's phones before. */
  isByLostPhone: (note: MembershipNote) => boolean;
}

interface CheckOptions {
  album: NoteAlbum;
  verify: Verify;
}

interface ReceiveOptions {
  album: NoteAlbum;
  /** Proven identity of the phone that sent the note. */
  sender: string;
  /** Identity of this phone's owner. */
  self: string;
  verify: Verify;
  discoveryKeyOf: DiscoveryKeyOf;
}

interface PeerOptions {
  album: NoteAlbum;
  self: string;
  /** The peer is in the album, or may be the one listed whom this phone does not know yet. */
  sharesAlbum: boolean;
}

interface ClaimOptions {
  identity: string;
  state: "in" | "out";
  now: number;
}

interface OwedOptions extends ClaimOptions {
  verify: Verify;
}

interface WriteOptions {
  self: string;
  /** Who the album lists now, without the removed; undefined for an identity not known yet. */
  listed: readonly (string | undefined)[];
  now: number;
  verify: Verify;
}

export type ReceivedNote = {
  /** False when the note told nothing new; `notes` is then unchanged. */
  isKept: boolean;
  notes: SavedNotes;
  /** Who the note is about. */
  identity: string;
  /** The note is about this phone's owner, and the newest one says "out". */
  amRemoved: boolean;
};

/** `notes` with `note` as the one that counts for its person. */
export function putNote(notes: SavedNotes, note: MembershipNote): SavedNotes {
  return { ...notes, [note.identity]: note };
}

/** The notes saved in an album's record. Drops every entry that is damaged, filed under someone else, or about another share key. Never throws. */
export function readSavedNotes(saved: unknown, options: SavedNotesOptions): SavedNotes {
  if (typeof saved !== "object" || saved === null) return {};
  const album = options.shareKey.toLowerCase();
  let notes: SavedNotes = {};
  for (const [identity, entry] of Object.entries(saved)) {
    const [error, note] = readNote(entry);
    if (error) continue;
    const isInPlace = note.identity === identity && note.album === album;
    if (isInPlace) notes = putNote(notes, note);
  }
  return notes;
}

/** The text of a kept note as it goes to another phone, without the share key. */
export function wireTextOf(note: MembershipNote, discoveryKeyOf: DiscoveryKeyOf): string {
  return JSON.stringify({ ...note, album: discoveryKeyOf(note.album) });
}

/**
 * Whether `note` counts over `known`. Counters of two Admins do not compare: the Admin now wins. Those of one
 * Admin's phones do, or the new phone's word about an old copy of the lists would let somebody back in.
 */
function isNews(note: MembershipNote, options: NewsOptions): boolean {
  const { known, isByAdminNow, isByLostPhone } = options;
  if (known === undefined) return true;
  const isKnownFromNow = isByAdminNow(known);
  if (!isKnownFromNow && !isByLostPhone(known)) return true;
  if (known.counter === note.counter && known.state === note.state) {
    return !isKnownFromNow && isByAdminNow(note);
  }
  return newerNote(known, note) === note;
}

/** Whether one of the Admin's phones before the one now signed the note. */
export function isByAdminBefore(note: MembershipNote, options: CheckOptions): boolean {
  const { album, verify } = options;
  const { shareKey, adminsBefore = [] } = album;
  return adminsBefore.some(
    (admin) => checkNote(note, { album: shareKey, admin, verify })[0] === null,
  );
}

/**
 * Checks a note from another phone and keeps it when it is news. `wire` comes
 * from `parseNote`. The error says why the note is refused.
 */
export function receiveNote(
  wire: MembershipNote,
  options: ReceiveOptions,
): OpenResult<ReceivedNote> {
  const { album, sender, self, verify, discoveryKeyOf } = options;
  const { admin, shareKey, notes } = album;
  const { identity, state } = wire;
  if (admin === undefined) return [new Error("the album's Admin is not known"), null];
  const isThisAlbum = wire.album === discoveryKeyOf(shareKey);
  if (!isThisAlbum) return [new Error("membership note is about another album"), null];
  // Only its owner shows an "in" note.
  const isAboutUs = identity === sender || identity === self;
  if (state === "in" && !isAboutUs) return [new Error('an "in" note about somebody else'), null];

  const isNew = notes[identity] === undefined && identity !== self;
  if (isNew && Object.keys(notes).length >= MAX_KNOWN_PEOPLE) {
    return [new Error("too many people in the album's notes"), null];
  }

  const check = { album: shareKey, admin, verify };
  const note = { ...wire, album: shareKey.toLowerCase() };
  const [error] = checkNote(note, check);
  const isStanding = state === "out" && isByAdminBefore(note, { album, verify });
  if (error && !isStanding) return [error, null];

  const isKept = isNews(note, {
    known: notes[identity],
    isByAdminNow: (known) => checkNote(known, check)[0] === null,
    isByLostPhone: (known) => isByAdminBefore(known, { album, verify }),
  });
  const after = isKept ? putNote(notes, note) : notes;
  const amRemoved = identity === self && self !== admin && after[identity]?.state === "out";
  return [null, { isKept, notes: after, identity, amRemoved }];
}

/**
 * On the phone of somebody who left and waits for the Admin to see it: the
 * Admin's "out" about them, when it is newer than the "in" they had. Without
 * that "in", an "out" passed on by somebody else may be from an earlier Remove,
 * so only the Admin's own phone counts.
 */
export function leaveSeenIn(
  wire: MembershipNote,
  options: ReceiveOptions,
): MembershipNote | undefined {
  const { album, sender, self } = options;
  const isFromAdmin = sender === album.admin;
  if (album.notes[self] === undefined && !isFromAdmin) return undefined;
  const [error, received] = receiveNote(wire, options);
  if (error || received.identity !== self || !received.amRemoved) return undefined;
  return received.notes[self];
}

/** The notes to hand to a connected phone; `peer` is its proven identity. */
export function notesFor(peer: string, options: PeerOptions): MembershipNote[] {
  const { album, self, sharesAlbum } = options;
  const { admin, notes } = album;
  if (peer === self) return [];
  const theirs = notes[peer];
  if (theirs?.state === "out") return [theirs];
  if (self === admin) {
    if (theirs === undefined) return [];
    return [theirs, ...Object.values(notes).filter((note) => note.state === "out")];
  }
  const own = notes[self];
  const isShown = own?.state === "in" && (sharesAlbum || peer === admin);
  return isShown ? [own] : [];
}

/** Admin: the claim to sign next about a person. */
export function nextClaim(album: NoteAlbum, options: ClaimOptions): MembershipClaim {
  const { identity, state, now } = options;
  const counter = nextCounter(album.notes[identity]);
  return { album: album.shareKey, identity, state, counter, at: now };
}

/** Admin: the claim to sign so that the newest note about a person says `state`. None when a note of the Admin now says so already. */
export function claimOwed(album: NoteAlbum, options: OwedOptions): MembershipClaim | undefined {
  const { identity, state, now, verify } = options;
  const { admin, shareKey, notes } = album;
  const known = notes[identity];
  const isSaid =
    admin !== undefined &&
    known?.state === state &&
    checkNote(known, { album: shareKey, admin, verify })[0] === null;
  return isSaid ? undefined : nextClaim(album, { identity, state, now });
}

/**
 * Admin's start: the "in" claims to sign. One for each listed person who has no
 * note, or only one signed by an earlier Admin. An own "out" stays: the Remove
 * may have been cut short. So does one signed by the phone this one took the place of.
 */
export function notesToWrite(album: NoteAlbum, options: WriteOptions): MembershipClaim[] {
  const { self, listed, now, verify } = options;
  const { admin, shareKey, notes } = album;
  if (admin !== self) return [];
  const claims: MembershipClaim[] = [];
  for (const identity of new Set(listed)) {
    if (identity === undefined || identity === self) continue;
    const known = notes[identity];
    const isDone = known && checkNote(known, { album: shareKey, admin, verify })[0] === null;
    const isStanding = known?.state === "out" && isByAdminBefore(known, { album, verify });
    if (!isDone && !isStanding) claims.push(nextClaim(album, { identity, state: "in", now }));
  }
  return claims;
}

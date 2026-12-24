/**
 * "Out" notes for somebody who still knows the album by a former share key.
 * Up to v0.6.0 each Remove gave the album a new key, and a phone that was off
 * then never learns it: it can only check a note signed for the key it has.
 * The signed part names that key, so the note counts in no other album.
 * Every key here is 64 lower-case hex.
 */
import type { IdentityProof } from "../ports/drive-store";
import { checkNote, type MembershipClaim, type MembershipNote, readNote } from "./membership-note";

export type FormerKeyNotes = readonly MembershipNote[];

interface OwedOptions {
  /** Identities the Admin removed and did not let in again. */
  removed: readonly string[];
  formerKeys: readonly string[];
  now: number;
}

interface HearOptions {
  /** The former keys this phone knows the album by. */
  formerKeys: readonly string[];
  /** Identity key of the Admin now. */
  admin: string;
  verify(proof: IdentityProof): boolean;
  discoveryKeyOf(key: string): string;
}

interface NoteSubject {
  album: string;
  identity: string;
}

interface FormerKeyNotesForOptions {
  notes: FormerKeyNotes;
  /** The people the Admin's phone still counts as removed; undefined on any other phone, which cannot know. */
  removed: readonly string[] | undefined;
  /** The Admin gives a member everybody's notes, to pass on. */
  isGivenAll: boolean;
}

/** The notes saved in an album's record, without the damaged ones. Never throws. */
export function readFormerKeyNotes(saved: unknown): FormerKeyNotes {
  if (!Array.isArray(saved)) return [];
  return saved.flatMap((entry: unknown) => {
    const [error, note] = readNote(entry);
    return error || note.state !== "out" ? [] : [note];
  });
}

function hasNote(notes: FormerKeyNotes, about: NoteSubject): boolean {
  return notes.some(({ album, identity }) => {
    return album === about.album && identity === about.identity;
  });
}

/** `notes` with `note`; one per person and key is enough, as each says "out". */
export function withFormerKeyNote(notes: FormerKeyNotes, note: MembershipNote): FormerKeyNotes {
  return hasNote(notes, note) ? notes : [...notes, note];
}

/** Admin: what to sign so that each person removed can hear it under every former key. */
export function formerClaimsOwed(notes: FormerKeyNotes, options: OwedOptions): MembershipClaim[] {
  const { removed, formerKeys, now } = options;
  return removed.flatMap((identity) => {
    const unsigned = formerKeys.filter((album) => !hasNote(notes, { album, identity }));
    return unsigned.map((album) => ({ album, identity, state: "out", counter: 1, at: now }));
  });
}

/** A note from another phone, with the former key it was signed for. Undefined when it is not a good "out" for one of them. */
export function hearFormerKeyNote(
  wire: MembershipNote,
  options: HearOptions,
): MembershipNote | undefined {
  const { formerKeys, admin, verify, discoveryKeyOf } = options;
  const album = formerKeys.find((key) => discoveryKeyOf(key) === wire.album);
  if (album === undefined || wire.state !== "out") return undefined;
  const [error, note] = checkNote({ ...wire, album }, { album, admin, verify });
  return error ? undefined : note;
}

/** The notes to hand to a connected phone; `peer` is its proven identity. */
export function formerKeyNotesFor(peer: string, options: FormerKeyNotesForOptions): FormerKeyNotes {
  const { notes, removed, isGivenAll } = options;
  return notes.filter(({ identity }) => {
    const isStillOut = removed === undefined || removed.includes(identity);
    return isStillOut && (isGivenAll || identity === peer);
  });
}

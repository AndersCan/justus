/**
 * What the Admin's notes say of a person who lost a phone: the album names them by their first phone, and by a
 * new one that was let in by itself. Decision in docs/adr/0011-a-lost-phone.md.
 */
import type { SavedNotes } from "../albums/keep-notes";
import type { MembershipNote } from "../albums/membership-note";
import type { RemovedPerson } from "../albums/removed-people";

interface PersonNotesOptions {
  /** The person's phones that count, the first one first. */
  phones: readonly string[];
}

/** The note that counts: a Remove signs an "out" for each of their phones, so an "in" that is left came after it. */
export function noteOfPerson(
  notes: SavedNotes,
  options: PersonNotesOptions,
): MembershipNote | undefined {
  const theirs = options.phones.flatMap((phone) => notes[phone] ?? []);
  return theirs.find(({ state }) => state === "in") ?? theirs[0];
}

interface EarlierDrivesOptions {
  /** The phone that was let in. */
  phone: string;
  /** Whose device it is. */
  personOf(identity: string): string;
}

export interface EarlierDrive {
  key: string;
  identity: string;
}

/** The drives of the person's other phones that went off the lists with a Remove. */
export function earlierDrivesOf(
  removed: readonly RemovedPerson[],
  options: EarlierDrivesOptions,
): EarlierDrive[] {
  const { phone, personOf } = options;
  const person = personOf(phone);
  return removed.flatMap(({ key, identity }) => {
    const isTheirs = identity !== undefined && identity !== phone && personOf(identity) === person;
    return isTheirs ? [{ key, identity }] : [];
  });
}

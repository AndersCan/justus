/**
 * Where each person stood in an album saved before standings were kept, worked
 * out once from what the record already holds. Pure: nothing is read or written.
 */
import type { MembershipNote } from "./membership-note";
import type { Standing } from "./person-in-album-machine";

/** The parts of a saved album record that say where people stand. */
export interface StandingRecord {
  role: string;
  /** Identity to the Admin's newest note about them. */
  notes?: Record<string, MembershipNote>;
  /** Drive key to the identity that holds it. */
  holders?: Record<string, string>;
  /** Identity to the Remove the Admin made. Only the creator's record keeps these. */
  removals?: Record<string, unknown>;
  /** Identity to the answer on their request. Only the creator's record keeps these. */
  answers?: Record<string, "accepted" | "declined">;
  /** Identity to the drive they are moving to. */
  moving?: Record<string, { key: string }>;
}

/** The standing of one identity, or undefined when the record says nothing about it. */
function standingOf(identity: string, record: StandingRecord): Standing | undefined {
  const { role, notes = {}, holders = {}, removals = {}, answers = {}, moving = {} } = record;
  const note: MembershipNote | undefined = notes[identity];
  const inNote = note?.state === "in" ? note : undefined;
  const counterIn = inNote?.counter ?? 0;
  const isCreator = role === "creator";

  if (note?.state === "out") return { name: "removed", counter: note.counter, wasListed: false };
  if (isCreator && Object.hasOwn(removals, identity)) {
    // A Remove cut short before its "out" note leaves the "in" note behind.
    if (inNote) return { name: "removing", counter: inNote.counter, wasListed: false };
    return { name: "removed", counter: 0, wasListed: false };
  }
  if (Object.values(holders).includes(identity)) {
    return { name: "inAlbum", counter: counterIn, wasListed: true };
  }
  // The answer stays for as long as they are in the album. The Admin's lists, once read, say whether they left.
  const isAccepted = isCreator && answers[identity] === "accepted";
  if (isAccepted) return { name: "inAlbum", counter: counterIn, wasListed: true };
  // On their way to the album's new drives: the lists do not name them yet.
  const isMoving = Object.hasOwn(moving, identity);
  if (isMoving) return { name: "inAlbum", counter: counterIn, wasListed: false };
  if (inNote) return { name: "inAlbum", counter: inNote.counter, wasListed: false };
  return undefined;
}

/** The standing of every identity the record names, keyed by identity (lower-case hex). Anybody it does not name is left out. */
export function firstStandings(record: StandingRecord): Record<string, Standing> {
  const { notes = {}, holders = {}, removals = {}, answers = {}, moving = {} } = record;
  const identities = new Set([
    ...Object.keys(notes),
    ...Object.values(holders),
    ...Object.keys(removals),
    ...Object.keys(answers),
    ...Object.keys(moving),
  ]);
  return Object.fromEntries(
    [...identities].flatMap((identity) => {
      const standing = standingOf(identity, record);
      return standing === undefined ? [] : [[identity, standing]];
    }),
  );
}

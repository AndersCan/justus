/**
 * The membership note: the album's Admin signs that one person is in or out of
 * one album. Any phone may keep it and hand it on; the signature is what counts.
 * The counter orders the notes of one person in one album. `at` is only shown:
 * a clock set back must not let an old "in" beat a newer "out".
 */
import { isTextJSON, MAX_MEMBERSHIP_NOTE_CHARS } from "../membership/records";
import type { IdentityProof, IdentitySignature, OpenResult } from "../ports/drive-store";

const NOTE_VERSION = 1;
const SIGNING_CONTEXT = "justus/membership/v1";

const LOWER_HEX_KEY = /^[0-9a-f]{64}$/;
const LOWER_HEX_SIGNATURE = /^[0-9a-f]{128}$/;

/** What the Admin says. Keys are 64 lower-case hex. */
export type MembershipClaim = {
  /** The album's share key. */
  album: string;
  /** The person's identity key. */
  identity: string;
  state: "in" | "out";
  /** From 1, raised by the Admin per person and album. */
  counter: number;
  /** When it was made, in ms. Never decides anything. */
  at: number;
};

/** `publicKey` is the Admin's signing key: an identity key is a hash of it, so a reader needs both. */
export type MembershipNote = MembershipClaim & IdentitySignature & { version: 1 };

type Unchecked<T> = { [Key in keyof T]?: unknown };

function isMatch(value: unknown, pattern: RegExp): value is string {
  return typeof value === "string" && pattern.test(value);
}

function isWholeFrom(value: unknown, least: number): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= least;
}

function isClaim(value: Unchecked<MembershipClaim>): value is MembershipClaim {
  return (
    isMatch(value.album, LOWER_HEX_KEY) &&
    isMatch(value.identity, LOWER_HEX_KEY) &&
    (value.state === "in" || value.state === "out") &&
    isWholeFrom(value.counter, 1) &&
    isWholeFrom(value.at, 0)
  );
}

function isNote(value: Unchecked<MembershipNote>): value is MembershipNote {
  return (
    value.version === NOTE_VERSION &&
    isMatch(value.publicKey, LOWER_HEX_KEY) &&
    isMatch(value.signature, LOWER_HEX_SIGNATURE) &&
    isClaim(value)
  );
}

/** One encoding per claim: the order is fixed and no checked field can hold a ":". */
function signedBytes(claim: MembershipClaim): Uint8Array {
  const { album, identity, state, counter, at } = claim;
  return Buffer.from([SIGNING_CONTEXT, album, identity, state, counter, at].join(":"), "utf8");
}

/** Admin: signs `claim`. An error value when a field is wrong or signing fails. */
export async function makeNote(
  claim: MembershipClaim,
  options: { sign: (message: Uint8Array) => Promise<OpenResult<IdentitySignature>> },
): Promise<OpenResult<MembershipNote>> {
  const { state, counter, at } = claim;
  const album = claim.album.toLowerCase();
  const identity = claim.identity.toLowerCase();
  const clean: MembershipClaim = { album, identity, state, counter, at };
  if (!isClaim(clean)) return [new Error("membership claim has a wrong field"), null];
  const [signError, signed] = await options.sign(signedBytes(clean));
  if (signError) return [signError, null];
  const { publicKey, signature } = signed;
  return [null, { version: NOTE_VERSION, ...clean, publicKey, signature }];
}

/** Reads the JSON text of a note from a peer. Checks its shape only: `checkNote` checks who signed it. Never throws. */
export function parseNote(text: unknown): OpenResult<MembershipNote> {
  if (typeof text !== "string") return [new Error("membership note is not text"), null];
  if (text.length > MAX_MEMBERSHIP_NOTE_CHARS)
    return [new Error("membership note is too large"), null];
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return [new Error("membership note is not JSON"), null];
  }
  return readNote(raw);
}

/** A note out of parsed JSON, with the known fields only. Checks its shape only. Never throws. */
export function readNote(raw: unknown): OpenResult<MembershipNote> {
  if (!isTextJSON(raw)) return [new Error("membership note is not an object"), null];
  if (raw.version !== NOTE_VERSION)
    return [new Error("membership note has an unknown version"), null];
  if (!isNote(raw)) return [new Error("membership note has a wrong field"), null];
  const { album, identity, state, counter, at, publicKey, signature } = raw;
  return [
    null,
    { version: NOTE_VERSION, album, identity, state, counter, at, publicKey, signature },
  ];
}

/** The note itself when it is about `album` and signed by the identity `admin`, else an error value. */
export function checkNote(
  note: MembershipNote,
  options: { album: string; admin: string; verify: (proof: IdentityProof) => boolean },
): OpenResult<MembershipNote> {
  if (!isNote(note)) return [new Error("membership note has a wrong field"), null];
  if (note.album !== options.album.toLowerCase())
    return [new Error("membership note is about another album"), null];
  const isSigned = options.verify({
    identityKey: options.admin.toLowerCase(),
    publicKey: note.publicKey,
    signature: note.signature,
    message: signedBytes(note),
  });
  return isSigned ? [null, note] : [new Error("membership note is not signed by the Admin"), null];
}

/** The note that counts, of two checked notes about the same person and album. On the same counter "out" wins. */
export function newerNote(first: MembershipNote, second: MembershipNote): MembershipNote {
  if (first.counter !== second.counter) return first.counter > second.counter ? first : second;
  return second.state === "out" ? second : first;
}

/** Admin: the counter for the next note about a person, from the newest one known. */
export function nextCounter(known: MembershipNote | undefined): number {
  return known ? known.counter + 1 : 1;
}

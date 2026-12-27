/**
 * The texts that travel through a helper while the Admin's phone is off: the
 * Admin's card, somebody's ask, and the Admin's letter that answers it. Each is
 * signed by who wrote it, under a label of its own, so the helper can only hold
 * one back. Decision in docs/adr/0007-helper.md.
 */
import type { DriveStore, OpenResult } from "../ports/drive-store";
import {
  type Answer,
  DRIVE_FIELD_XWING,
  isHexKey,
  isNoteText,
  isTextJSON,
  MAX_SIGNED_BYTES,
  parseAnswer,
  parseSigned,
  peerName,
  type Signed,
  xwingKeyOf,
} from "./records";

/** The key the Admin's phone opens asks with, so an ask can be sealed while that phone is off. */
export type CardText = {
  v: 1;
  /** The Admin's identity drive. */
  from: string;
  /** The identity drive of the one helper that may show it. */
  helper: string;
  boxKey: string;
};

/** An ask as it stands in the asker's outbox, with what the Admin needs to answer while the asker is off. */
export type AskText = {
  v: 1;
  /** The asker's identity drive. */
  from: string;
  /** The identity the link named: the Admin. */
  to: string;
  code: string;
  askedAt: number;
  name: string;
  /** A version of the asker's identity drive with this ask in its outbox, 1 or more. A copy at this version or a later one that lacks the ask shows that it is over; an older copy shows nothing. */
  outboxVersion: number;
  /** The asker's album drive and link end, sealed to the Admin. Absent: the ask is taken back. */
  sealedKey?: string;
  xwingKey: string;
};

export type LetterText = {
  v: 1;
  /** The asker's identity drive. */
  to: string;
  /** When the ask was made, as the asker's outbox says. */
  askedAt: number;
  /** When the Admin answered. A later answer to the same ask has a later time, also when their clock went back. */
  answeredAt: number;
  /** The drive the asker asked to add to the album. */
  key: string;
  answer: Answer;
  /** The text of the helper's "in" note, so the asker can take the album from the helper. */
  helperNote?: string;
};

interface SignedKind<T> {
  name: string;
  /** Comes before the text in the signed bytes: a text signed as one kind never reads as another. */
  label: string;
  parse(raw: { [field: string]: unknown }): T | undefined;
}

interface ReadOptions {
  verify: DriveStore["verifyIdentity"];
}

interface ReadFromOptions extends ReadOptions {
  /** The identity the link named: the Admin. */
  from: string;
}

interface ReadCardOptions extends ReadFromOptions {
  /** The proven identity that showed it. */
  helper: string;
}

interface CheckOptions<T> extends ReadOptions {
  signed: Signed;
  signerOf: (text: T) => string;
}

interface TextOptions {
  text: string;
}

function hexKeyOf(value: unknown): string | undefined {
  return typeof value === "string" && isHexKey(value) ? value.toLowerCase() : undefined;
}

function timeOf(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function versionOf(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

/** Only these settle an ask. "handedOver" proves itself on a connection, and "received" is no answer yet. */
function isLetterAnswer(value: Answer): boolean {
  const { answer } = value;
  return answer === "accepted" || answer === "declined" || answer === "linkOff";
}

const CARD: SignedKind<CardText> = {
  name: "card",
  label: "justus-card/v1:",
  parse(raw) {
    const from = hexKeyOf(raw.from);
    const helper = hexKeyOf(raw.helper);
    const boxKey = hexKeyOf(raw.boxKey);
    if (from === undefined || helper === undefined || boxKey === undefined) return undefined;
    return { v: 1, from, helper, boxKey };
  },
};

const ASK: SignedKind<AskText> = {
  name: "ask",
  label: "justus-ask/v1:",
  parse(raw) {
    const { sealedKey } = raw;
    const from = hexKeyOf(raw.from);
    const admin = hexKeyOf(raw.to);
    const code = hexKeyOf(raw.code);
    const askedAt = timeOf(raw.askedAt);
    const xwingKey = xwingKeyOf(JSON.stringify({ [DRIVE_FIELD_XWING]: raw.xwingKey }));
    if (from === undefined || admin === undefined || code === undefined) return undefined;
    const outboxVersion = versionOf(raw.outboxVersion);
    if (askedAt === undefined || xwingKey === undefined) return undefined;
    if (outboxVersion === undefined) return undefined;
    const name = peerName(raw.name, "");
    const ask = { v: 1, from, to: admin, code, askedAt, name, outboxVersion, xwingKey } as const;
    if (sealedKey === undefined) return ask;
    if (typeof sealedKey !== "string" || !/^[0-9a-f]+$/i.test(sealedKey)) return undefined;
    return { ...ask, sealedKey: sealedKey.toLowerCase() };
  },
};

const LETTER: SignedKind<LetterText> = {
  name: "letter",
  label: "justus-letter/v1:",
  parse(raw) {
    const asker = hexKeyOf(raw.to);
    const key = hexKeyOf(raw.key);
    const askedAt = timeOf(raw.askedAt);
    const answeredAt = timeOf(raw.answeredAt);
    const answer = parseAnswer(raw.answer);
    if (asker === undefined || key === undefined) return undefined;
    if (askedAt === undefined || answeredAt === undefined) return undefined;
    if (answer === undefined || !isLetterAnswer(answer)) return undefined;
    const letter = { v: 1, to: asker, askedAt, answeredAt, key, answer } as const;
    return isNoteText(raw.helperNote) ? { ...letter, helperNote: raw.helperNote } : letter;
  },
};

function parseText<T>(kind: SignedKind<T>, options: TextOptions): T | undefined {
  try {
    const raw: unknown = JSON.parse(options.text);
    return isTextJSON(raw) && raw.v === 1 ? kind.parse(raw) : undefined;
  } catch {
    return undefined;
  }
}

function signedBytes(label: string, options: TextOptions): Uint8Array {
  return Buffer.from(`${label}${options.text}`, "utf8");
}

interface WriteOptions<T> {
  sign: DriveStore["signAsIdentity"];
  text: T;
}

/** Signs `text`. An error value when no reader would take it, or signing fails. */
async function write<T>(
  kind: SignedKind<T>,
  options: WriteOptions<T>,
): Promise<OpenResult<Signed>> {
  const { name, label } = kind;
  const text = JSON.stringify(options.text);
  if (Buffer.byteLength(text, "utf8") > MAX_SIGNED_BYTES) {
    return [new Error(`${name} is too large`), null];
  }
  if (parseText(kind, { text }) === undefined)
    return [new Error(`${name} has a wrong field`), null];
  const [signError, signed] = await options.sign(signedBytes(label, { text }));
  if (signError) return [signError, null];
  const { publicKey, signature } = signed;
  return [null, { text, publicKey, signature }];
}

/** What `signed` says, or undefined unless `signerOf` signed exactly this text as this kind and it is one this version knows. */
function read<T>(kind: SignedKind<T>, options: CheckOptions<T>): T | undefined {
  const { signerOf, verify } = options;
  const signed = parseSigned(options.signed);
  const said = signed && parseText(kind, signed);
  if (signed === undefined || said === undefined) return undefined;
  const { publicKey, signature } = signed;
  const identityKey = signerOf(said).toLowerCase();
  const message = signedBytes(kind.label, signed);
  return verify({ identityKey, publicKey, signature, message }) ? said : undefined;
}

/** Admin: signs the card that one helper shows to who asks. */
export function writeCard(
  sign: DriveStore["signAsIdentity"],
  text: CardText,
): Promise<OpenResult<Signed>> {
  return write(CARD, { sign, text });
}

/** The card, or undefined unless the Admin the link named signed it as their own, for the phone that shows it. Anybody can get a helper's card and pass it on: who answers it with an ask gives away the link. */
export function readCard(card: Signed, options: ReadCardOptions): CardText | undefined {
  const { from, helper, verify } = options;
  const said = read(CARD, { signed: card, verify, signerOf: () => from });
  if (said?.from !== from.toLowerCase()) return undefined;
  return said.helper === helper.toLowerCase() ? said : undefined;
}

/** Asker: signs an ask for a helper to keep. */
export function writeAsk(
  sign: DriveStore["signAsIdentity"],
  text: AskText,
): Promise<OpenResult<Signed>> {
  return write(ASK, { sign, text });
}

/** The ask, or undefined unless the asker it names signed it. Who that is, and whom they asked, is for the caller to check. */
export function readAsk(ask: Signed, options: ReadOptions): AskText | undefined {
  return read(ASK, { signed: ask, verify: options.verify, signerOf: ({ from }) => from });
}

/** Admin: signs the answer to one ask. */
export function writeLetter(
  sign: DriveStore["signAsIdentity"],
  text: LetterText,
): Promise<OpenResult<Signed>> {
  return write(LETTER, { sign, text });
}

/** What the letter says, or undefined unless the Admin the link named signed it. */
export function readLetter(letter: Signed, options: ReadFromOptions): LetterText | undefined {
  const { from, verify } = options;
  return read(LETTER, { signed: letter, verify, signerOf: () => from });
}

type LetterTimes = Pick<LetterText, "askedAt" | "answeredAt">;

interface OlderLetterOptions {
  /** The letter to the same asker, about the same code, that is known already. */
  than: LetterTimes;
}

/** Whether `letter` was overtaken: the other one answers a newer ask, or the same ask later. A helper keeps the newest; an asker takes no older one than it has seen. */
export function isOlderLetter(letter: LetterTimes, options: OlderLetterOptions): boolean {
  const { than } = options;
  if (letter.askedAt !== than.askedAt) return letter.askedAt < than.askedAt;
  return letter.answeredAt < than.answeredAt;
}

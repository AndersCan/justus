/**
 * The two texts about a new phone that takes the place of a lost one: a computer names it and it agrees, by
 * one text both sign, and a phone it replaces says yes or no. Decision in docs/adr/0011-a-lost-phone.md.
 */
import { isHexKey, type Signed } from "../membership/records";
import { readSigned, type SignedKind, writeSigned } from "../membership/signed-texts";
import type { DriveStore, OpenResult } from "../ports/drive-store";
import type { VerifyOptions } from "../devices/device-texts";

/** A computer names the phone that takes the place of its person's old one. */
export type NewPhoneText = {
  v: 1;
  /** The identity of the phone it replaces. */
  old: string;
  /** The identity of the new phone. */
  phone: string;
  /** The identity of the computer that names it. */
  computer: string;
  /** From 1. The newest naming of one computer counts. */
  counter: number;
};

/** A phone says whether a new phone is its person's. */
export type PhoneAnswerText = {
  v: 1;
  /** The identity of the phone that answers. */
  from: string;
  /** The identity of the new phone. */
  phone: string;
  answer: "yes" | "no";
};

type Sign = DriveStore["signAsIdentity"];

function keyOf(value: unknown): string | undefined {
  return typeof value === "string" && isHexKey(value) ? value.toLowerCase() : undefined;
}

const NEW_PHONE: SignedKind<NewPhoneText> = {
  name: "new phone",
  label: "justus-new-phone/v1:",
  parse(raw) {
    const { counter } = raw;
    const old = keyOf(raw.old);
    const phone = keyOf(raw.phone);
    const computer = keyOf(raw.computer);
    const isNamed = old !== undefined && phone !== undefined && computer !== undefined;
    if (!isNamed || typeof counter !== "number") return undefined;
    if (!Number.isSafeInteger(counter) || counter < 1) return undefined;
    const isThreeDevices = new Set([old, phone, computer]).size === 3;
    return isThreeDevices ? { v: 1, old, phone, computer, counter } : undefined;
  },
};

const PHONE_ANSWER: SignedKind<PhoneAnswerText> = {
  name: "answer about a new phone",
  label: "justus-phone-answer/v1:",
  parse(raw) {
    const { answer } = raw;
    const from = keyOf(raw.from);
    const phone = keyOf(raw.phone);
    if (from === undefined || phone === undefined) return undefined;
    if (from === phone) return undefined;
    return answer === "yes" || answer === "no" ? { v: 1, from, phone, answer } : undefined;
  },
};

/** The computer names the phone, or the phone agrees: both sign the same text. */
export function writeNewPhone(sign: Sign, text: NewPhoneText): Promise<OpenResult<Signed>> {
  const { old, phone, computer, counter } = text;
  // In one order, whoever made it: the two texts have to be the same.
  return writeSigned(NEW_PHONE, { sign, text: { v: 1, old, phone, computer, counter } });
}

interface SignerOptions extends VerifyOptions {
  signer: "computer" | "phone";
}

/** The naming, or undefined unless that device signed it. */
export function readNewPhone(signed: Signed, options: SignerOptions): NewPhoneText | undefined {
  const { verify, signer } = options;
  return readSigned(NEW_PHONE, { signed, verify, signerOf: (said) => said[signer] });
}

export function writePhoneAnswer(sign: Sign, text: PhoneAnswerText): Promise<OpenResult<Signed>> {
  return writeSigned(PHONE_ANSWER, { sign, text });
}

/** The answer, or undefined unless the phone it names signed it. */
export function readPhoneAnswer(
  signed: Signed,
  options: VerifyOptions,
): PhoneAnswerText | undefined {
  const { verify } = options;
  return readSigned(PHONE_ANSWER, { signed, verify, signerOf: ({ from }) => from });
}

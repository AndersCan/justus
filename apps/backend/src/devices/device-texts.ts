/**
 * The two texts that say which computers are a person's: the list their phone signs, and the word of each
 * computer that it is theirs. It takes both. Decision in docs/adr/0009-a-person-has-devices.md.
 */
import { cutName } from "../cut-name";
import { isHexKey, isTextJSON, parseAll, peerName, type Signed } from "../membership/records";
import { readSigned, type SignedKind, writeSigned } from "../membership/signed-texts";
import type { DriveStore, OpenResult } from "../ports/drive-store";

/** How many computers one person can have. */
export const MAX_COMPUTERS = 8;
/** Most computers and shut-outs together, so that a list always fits: a shut-out only moves a computer from one to the other. */
export const MAX_ON_LIST = 70;
/** Longest name of a computer on a list. */
export const MAX_COMPUTER_NAME = 40;

/** `isPhone`: a phone that was added as a computer is. Versions that do not know the field leave it out of what they read. */
export type ListedComputer = { identity: string; name: string; isPhone?: true };

/** The person's computers, signed by the phone that speaks for the person. */
export type DeviceListText = {
  v: 1;
  /** The identity of the person's first phone. */
  person: string;
  /** The identity of the phone that signs. */
  from: string;
  /** From 1. A list with a higher one takes the place of an older one. */
  counter: number;
  computers: readonly ListedComputer[];
  /** Identities of computers that are the person's no more, for good. */
  shutOut: readonly string[];
};

/** A computer says whose it is. */
export type MyPersonText = {
  v: 1;
  person: string;
  /** The identity of the computer. */
  from: string;
  /** From 1. The newest word of a computer counts. */
  counter: number;
};

type Sign = DriveStore["signAsIdentity"];

export interface VerifyOptions {
  verify: DriveStore["verifyIdentity"];
}

function keyOf(value: unknown): string | undefined {
  return typeof value === "string" && isHexKey(value) ? value.toLowerCase() : undefined;
}

function counterOf(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

function computerOf(value: unknown): ListedComputer | undefined {
  if (!isTextJSON(value)) return undefined;
  const identity = keyOf(value.identity);
  const name = cutName(peerName(value.name, "Computer"), { max: MAX_COMPUTER_NAME });
  if (identity === undefined) return undefined;
  // Only exactly true: a list from an older version, or a value that is not a flag, reads as a computer.
  return value.isPhone === true ? { identity, name, isPhone: true } : { identity, name };
}

function keysOf(value: unknown): string[] | undefined {
  if (!Array.isArray(value) || value.length > MAX_ON_LIST) return undefined;
  const keys = value.flatMap((each) => keyOf(each) ?? []);
  return keys.length === value.length ? keys : undefined;
}

interface Header {
  person: string;
  from: string;
  counter: number;
}

function headerOf(raw: { [field: string]: unknown }): Header | undefined {
  const person = keyOf(raw.person);
  const from = keyOf(raw.from);
  const counter = counterOf(raw.counter);
  if (person === undefined || from === undefined) return undefined;
  return counter === undefined ? undefined : { person, from, counter };
}

const DEVICE_LIST: SignedKind<DeviceListText> = {
  name: "device list",
  label: "justus-devices/v1:",
  parse(raw) {
    const header = headerOf(raw);
    const computers = parseAll(raw.computers, { most: MAX_COMPUTERS, read: computerOf });
    const shutOut = keysOf(raw.shutOut);
    if (header === undefined || computers === undefined || shutOut === undefined) return undefined;
    return { v: 1, ...header, computers, shutOut };
  },
};

const MY_PERSON: SignedKind<MyPersonText> = {
  name: "word of a computer",
  label: "justus-my-person/v1:",
  parse(raw) {
    const header = headerOf(raw);
    return header && { v: 1, ...header };
  },
};

/** Phone: signs the person's list. */
export function writeDeviceList(sign: Sign, text: DeviceListText): Promise<OpenResult<Signed>> {
  return writeSigned(DEVICE_LIST, { sign, text });
}

/** The list, or undefined unless the person's phone signed it. */
export function readDeviceList(signed: Signed, options: VerifyOptions): DeviceListText | undefined {
  const { verify } = options;
  const said = readSigned(DEVICE_LIST, { signed, verify, signerOf: ({ from }) => from });
  return said?.from === said?.person ? said : undefined;
}

/** Computer: signs whose it is. */
export function writeMyPerson(sign: Sign, text: MyPersonText): Promise<OpenResult<Signed>> {
  return writeSigned(MY_PERSON, { sign, text });
}

/** The word, or undefined unless the computer it names signed it. */
export function readMyPerson(signed: Signed, options: VerifyOptions): MyPersonText | undefined {
  const { verify } = options;
  return readSigned(MY_PERSON, { signed, verify, signerOf: ({ from }) => from });
}

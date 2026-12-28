/**
 * Texts signed with an identity, each under a label of its own. Letters, device lists and the like are
 * kinds of them: `text` is the exact text that was signed, so an unknown field in it stays signed too.
 */
import type { DriveStore, OpenResult } from "../ports/drive-store";
import { isTextJSON, MAX_SIGNED_BYTES, parseSigned, type Signed } from "./records";

export interface SignedKind<T> {
  name: string;
  /** Comes before the text in the signed bytes: a text signed as one kind never reads as another. */
  label: string;
  parse(raw: { [field: string]: unknown }): T | undefined;
}

interface WriteOptions<T> {
  sign: DriveStore["signAsIdentity"];
  text: T;
}

interface CheckOptions<T> {
  signed: Signed;
  signerOf: (text: T) => string;
  verify: DriveStore["verifyIdentity"];
}

interface TextOptions {
  text: string;
}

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

/** Signs `text`. An error value when no reader would take it, or signing fails. */
export async function writeSigned<T>(
  kind: SignedKind<T>,
  options: WriteOptions<T>,
): Promise<OpenResult<Signed>> {
  const { name, label } = kind;
  const text = JSON.stringify(options.text);
  if (Buffer.byteLength(text, "utf8") > MAX_SIGNED_BYTES) {
    return [new Error(`${name} is too large`), null];
  }
  if (parseText(kind, { text }) === undefined) {
    return [new Error(`${name} has a wrong field`), null];
  }
  const [signError, signed] = await options.sign(signedBytes(label, { text }));
  if (signError) return [signError, null];
  const { publicKey, signature } = signed;
  return [null, { text, publicKey, signature }];
}

/** What `signed` says, or undefined unless `signerOf` signed exactly this text as this kind and it is one this version knows. */
export function readSigned<T>(kind: SignedKind<T>, options: CheckOptions<T>): T | undefined {
  const { signerOf, verify } = options;
  const signed = parseSigned(options.signed);
  const said = signed && parseText(kind, signed);
  if (signed === undefined || said === undefined) return undefined;
  const { publicKey, signature } = signed;
  const identityKey = signerOf(said).toLowerCase();
  const message = signedBytes(kind.label, signed);
  return verify({ identityKey, publicKey, signature, message }) ? said : undefined;
}

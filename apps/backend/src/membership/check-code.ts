import { WORDS } from "./words";

/** Where in the hash each of the six words is read, 11 bits a word. */
const WORD_OFFSETS = [0, 2, 4, 6, 8, 10];

/**
 * The six words both phones show for one person, worked out from that person's identity key alone,
 * so they are the same in every album. Versions up to 1.0.1 show only the first three.
 */
export function checkCode(
  identity: string,
  crypto: Pick<typeof import("bare-crypto"), "createHash">,
): string {
  const hash = Buffer.from(
    crypto.createHash("sha-256").update(`justus-check:${identity.toLowerCase()}`).digest("hex"),
    "hex",
  );
  return WORD_OFFSETS.map((offset) => WORDS[hash.readUInt16BE(offset) & 2047]).join(" ");
}

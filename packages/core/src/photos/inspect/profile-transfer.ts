import { readFourcc, readU32, readU8 } from "../../video/mp4/byte-fields";

const HEAD_BYTES = 128;
const ENTRY_BYTES = 12;

/**
 * The number of the brightness curve (ITU-T H.273) that a colour profile names in its `cicp` tag (ICC.1:2022, 10.3).
 * undefined when it has none.
 */
export function readProfileTransfer(profile: Uint8Array): number | undefined {
  const start = HEAD_BYTES + 4;
  const end = Math.min(start + readU32(profile, HEAD_BYTES) * ENTRY_BYTES, profile.length);
  for (let at = start; at < end; at += ENTRY_BYTES) {
    if (readFourcc(profile, at) !== "cicp") continue;
    const tag = readU32(profile, at + 4);
    return readFourcc(profile, tag) === "cicp" ? readU8(profile, tag + 9) : undefined;
  }
  return undefined;
}

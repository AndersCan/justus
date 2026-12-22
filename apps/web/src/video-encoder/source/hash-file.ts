import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

const SLICE_BYTES = 4 * 1024 * 1024;

/** SHA-256 of a blob as lowercase hex, read in slices so a large video never sits in memory. */
export async function hashBlob(blob: Blob): Promise<string> {
  const hasher = sha256.create();
  for (let start = 0; start < blob.size; start += SLICE_BYTES) {
    const slice = blob.slice(start, start + SLICE_BYTES);
    hasher.update(new Uint8Array(await slice.arrayBuffer()));
  }
  return bytesToHex(hasher.digest());
}

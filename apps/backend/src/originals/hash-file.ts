import type { Files } from "../ports/files.ts";

export interface HashFileDeps {
  fs: Pick<Files, "closeSync" | "openSync" | "readSync">;
  createHash(): { update(bytes: Uint8Array): unknown; digest(encoding: "hex"): string };
}

const PIECE_BYTES = 1024 * 1024;

/** The sha256 of a whole file as 64 hex, read in pieces so that other work goes on between them. */
export async function hashFile(path: string, deps: HashFileDeps): Promise<string> {
  const { fs } = deps;
  const hash = deps.createHash();
  const handle = fs.openSync(path, "r");
  try {
    const piece = Buffer.alloc(PIECE_BYTES);
    let offset = 0;
    for (;;) {
      const length = fs.readSync(handle, piece, 0, PIECE_BYTES, offset);
      if (length === 0) break;
      hash.update(piece.subarray(0, length));
      offset += length;
      await new Promise((resolve) => setImmediate(resolve));
    }
    return hash.digest("hex");
  } finally {
    fs.closeSync(handle);
  }
}

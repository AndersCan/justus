import type { ReadBytes } from "@justus/core";
import type { Drive } from "../ports/drive-store.ts";
import type { Files } from "../ports/files.ts";

const LOCAL_READ_MS = 5_000;

export interface FileAt {
  path: string;
}

/** Reads a file of a drive whose bytes are on this phone. */
export function readerOfDrive(drive: Drive, options: FileAt): ReadBytes {
  return async (start, length) => {
    const end = start + length - 1;
    const found = await drive.readRange(options.path, { start, end, timeoutMs: LOCAL_READ_MS });
    if (found.kind !== "open") return new Uint8Array(0);
    const pieces: Uint8Array[] = [];
    for await (const piece of found.stream) pieces.push(piece);
    return Buffer.concat(pieces);
  };
}

/** Reads a file on this phone's disk. */
export function readerOfFile(files: Files, options: FileAt): ReadBytes {
  return (offset, length) => {
    const handle = files.openSync(options.path, "r");
    try {
      const bytes = Buffer.alloc(length);
      const count = files.readSync(handle, bytes, 0, length, offset);
      return Promise.resolve(bytes.subarray(0, count));
    } finally {
      files.closeSync(handle);
    }
  };
}

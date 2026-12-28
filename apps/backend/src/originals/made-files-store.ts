import type { OriginalFacts } from "@justus/core";
import type { Drive } from "../ports/drive-store.ts";
import type { Files } from "../ports/files.ts";
import type { MadeFile } from "./format-asker.ts";
import { readerOfFile } from "./format-check.ts";
import type { OriginalRef } from "./open-original.ts";

const PIECE_BYTES = 256 * 1024;

export interface StoreMadeOptions {
  fs: Files;
  photo: OriginalRef;
  /** The converted file on this phone's disk. */
  path: string;
  /** What that file is. */
  facts: OriginalFacts;
}

/**
 * Puts a converted photo into this phone's own drive as `/made/<photo>/<n>.jpg`. Always a new n: a phone that has
 * the older file, or fetches it now, would lose it when its path got other bytes.
 */
export async function storeMadeFile(drive: Drive, options: StoreMadeOptions): Promise<MadeFile> {
  const { fs, photo, facts } = options;
  const { bytes, width, height, hdr } = facts;
  const dir = `/made/${photo.id}`;
  const number = (await lastNumberIn(drive, { dir })) + 1;
  const path = `${dir}/${number}.jpg`;
  const read = readerOfFile(fs, { path: options.path });
  const metadata = { v: 1, of: photo.drive.discoveryKey, bytes, width, height, hdr };
  const writer = drive.writeStream(path, { metadata });
  let isStored = false;
  try {
    for (let at = 0; at < bytes; at += PIECE_BYTES) {
      await writer.write(await read(at, Math.min(PIECE_BYTES, bytes - at)));
    }
    await writer.end();
    isStored = true;
  } finally {
    if (!isStored) await writer.abort();
  }
  return { drive, path, bytes };
}

interface MadeFolder {
  dir: string;
}

/** Entries stay when their bytes are deleted, so the highest one is the last ever used. */
async function lastNumberIn(drive: Drive, options: MadeFolder): Promise<number> {
  const { dir } = options;
  let last = 0;
  for await (const { path } of drive.list(dir, { wait: false })) {
    const number = Number(path.slice(dir.length + 1, -".jpg".length));
    if (Number.isSafeInteger(number)) last = Math.max(last, number);
  }
  return last;
}

import type { Files } from "../ports/files.ts";
import type { HostConvert } from "./convert-port.ts";
import type { FormatAsk, FormatMade, FormatNo } from "./format-messages.ts";
import type { MadeFile } from "./format-asker.ts";
import type { OriginalRef } from "./open-original.ts";

export interface FormatMakerDeps {
  fs: Files;
  /** Where the original is spooled and the JPEG lands, in the app's cache. */
  workFolder: string;
  /** Path of the note that names the photo being converted, on disk before the phone starts. */
  crashNote: string;
  convert: HostConvert;
  /** The photo, when the sender gets this album's drives, the photo is in it and whole here, and this phone may add. */
  photoFor(sender: string, ask: FormatAsk): Promise<OriginalRef | undefined>;
  /** Passes the inspection, holds no place or camera data in any picture, and has HDR when the original has. */
  isCleanConverted(path: string, options: { mustBeHdr: boolean }): Promise<boolean>;
  /** Writes `/made/<photo>/<n>.jpg` with a new n into this phone's own drive of the album. */
  store(photo: OriginalRef, path: string): Promise<MadeFile>;
  send(sender: string, answer: FormatMade | FormatNo): void;
  now(): number;
}

export interface FormatMaker {
  /** Answers an ask from a proven sender. Never waits for another phone's bytes. */
  received(sender: string, message: FormatAsk): void;
  /** The same work for this phone's own page. */
  makeHere(photo: OriginalRef): Promise<MadeFile | "cannot" | "later">;
  /** Deletes every converted file but those sent in the last 10 s. Returns the bytes freed. */
  emptyCache(): Promise<number>;
  cacheBytes(): number;
}

/**
 * Converts originals this phone holds. One at a time, at most 50 megapixels, 60 an hour for one person; anything not
 * allowed gets the same `no`. A crash note found at the start means `cannot` for that photo. The cache holds 200 MB,
 * the longest unused goes first, never one sent in the last 10 s.
 */
export function createFormatMaker(_deps: FormatMakerDeps): FormatMaker {
  throw new Error("not built yet");
}

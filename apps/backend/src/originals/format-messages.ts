/** The one format a phone may ask for: a JPEG every page can draw. */
export type WantedFormat = "jpeg-1";

/** `album` and `drive` (of whoever added the photo) are discovery keys. */
export type FormatAsk = {
  kind: "formatAsk";
  ask: string;
  album: string;
  drive: string;
  photo: string;
  want: WantedFormat;
};
/** The JPEG is at `path` (`/made/<photo>/<n>.jpg`) in the sender's own drive of that album. */
export type FormatMade = { kind: "formatMade"; ask: string; path: string; bytes: number };
/** `no` is also the answer to everything not allowed, so it tells an asker nothing. */
export type FormatNo = { kind: "formatNo"; ask: string; why: "no" | "cannot" | "later" };

export type FormatMessage = FormatAsk | FormatMade | FormatNo;

/**
 * A format message off the wire, or undefined when it is malformed: a wrong type, a key that is not 64 hex, an
 * `ask` over 64 characters, a photo id not safe in a path, or a `path` not of the form `/made/<photo>/<n>.jpg`.
 */
export function parseFormatMessage(_value: unknown): FormatMessage | undefined {
  throw new Error("not built yet");
}

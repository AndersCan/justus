import { heldPath } from "../photos/holders.ts";
import { isHexKey, isTextJSON } from "../membership/records.ts";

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

/** The largest JPEG a phone makes or takes: over a byte for each of 52 megapixels. */
export const MAX_MADE_BYTES = 64 * 1024 * 1024;

const MAX_ASK_CHARS = 64;
const MADE_PATH = /^\/made\/([^/]+)\/[1-9]\d{0,8}\.jpg$/;
const REFUSALS: readonly FormatNo["why"][] = ["no", "cannot", "later"];

/**
 * A format message off the wire, or undefined when it is malformed: a wrong type, a key that is not 64 hex, an
 * `ask` over 64 characters, a photo id not safe in a path, or a `path` not of the form `/made/<photo>/<n>.jpg`.
 */
export function parseFormatMessage(value: unknown): FormatMessage | undefined {
  if (!isTextJSON(value)) return undefined;
  const { ask } = value;
  if (!isAskId(ask)) return undefined;
  switch (value.kind) {
    case "formatAsk":
      return parseAsk(value, { ask });
    case "formatMade":
      return parseMade(value, { ask });
    case "formatNo":
      return parseNo(value, { ask });
    default:
      return undefined;
  }
}

/** The photo a made path belongs to, or undefined when it is not of the form `/made/<photo>/<n>.jpg`. */
export function photoOfMadePath(path: string): string | undefined {
  const id = MADE_PATH.exec(path)?.[1];
  return id !== undefined && isSafeId(id) ? id : undefined;
}

type Fields = Record<string, unknown>;
type AskId = Pick<FormatMessage, "ask">;

function parseAsk(fields: Fields, options: AskId): FormatAsk | undefined {
  const { photo, want } = fields;
  const album = parseKey(fields.album);
  const drive = parseKey(fields.drive);
  if (album === undefined || drive === undefined) return undefined;
  if (typeof photo !== "string" || !isSafeId(photo)) return undefined;
  if (want !== "jpeg-1") return undefined;
  return { kind: "formatAsk", ask: options.ask, album, drive, photo, want };
}

function parseMade(fields: Fields, options: AskId): FormatMade | undefined {
  const { path, bytes } = fields;
  if (typeof path !== "string" || photoOfMadePath(path) === undefined) return undefined;
  if (typeof bytes !== "number" || !Number.isSafeInteger(bytes)) return undefined;
  const isAllowedSize = bytes >= 1 && bytes <= MAX_MADE_BYTES;
  if (!isAllowedSize) return undefined;
  return { kind: "formatMade", ask: options.ask, path, bytes };
}

function parseNo(fields: Fields, options: AskId): FormatNo | undefined {
  const why = REFUSALS.find((known) => known === fields.why);
  return why === undefined ? undefined : { kind: "formatNo", ask: options.ask, why };
}

function isAskId(ask: unknown): ask is string {
  return typeof ask === "string" && ask !== "" && ask.length <= MAX_ASK_CHARS;
}

function parseKey(value: unknown): string | undefined {
  return typeof value === "string" && isHexKey(value) ? value.toLowerCase() : undefined;
}

function isSafeId(id: string): boolean {
  return heldPath(id) !== undefined;
}

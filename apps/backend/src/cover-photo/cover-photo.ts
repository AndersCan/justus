import { MAX_FOLDER_BYTES } from "../albums/keyring";
import { readRecord } from "../membership/join";
import { isHexKey, isTextJSON } from "../membership/records";
import type { P2pLog } from "../p2p-log";
import type { Drive } from "../ports/drive-store";

/** The longest id of a photo that can be named as a Cover photo. */
export const MAX_COVER_ID_LENGTH = 128;

const FOLDER_PATH = "/folder.json";

/**
 * Returns the Cover photo as `<drive key in lower case>:<photo id>`, or undefined when the value is not one. The
 * id is kept as it is, with nothing trimmed; it may hold ":" but not "/", "\", or a character below U+0020.
 */
export function readCoverKey(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const colon = value.indexOf(":");
  if (colon === -1) return undefined;
  const key = value.slice(0, colon);
  const id = value.slice(colon + 1);
  if (!isHexKey(key) || !isCoverId(id)) return undefined;
  const lowerKey = key.toLowerCase();
  return `${lowerKey}:${id}`;
}

function isCoverId(id: string): boolean {
  if (id.length === 0 || id.length > MAX_COVER_ID_LENGTH) return false;
  for (const character of id) {
    const isSeparator = character === "/" || character === "\\";
    if (isSeparator || character < " ") return false;
  }
  return true;
}

/** What `/folder.json` says now. Without `cover` no photo is marked. */
export interface CoverChange {
  cover?: string;
}

interface CoverUpdateOptions {
  /** The Cover photo this phone has saved for the album. */
  current: string | undefined;
  /** Longest the read may take: the file can be on no phone that is connected. */
  timeoutMs: number;
  log: P2pLog;
}

/**
 * Reads the album's `/folder.json` and returns the change to the saved Cover photo, or undefined when nothing
 * changes or the file cannot be read as a version-1 object. Never rejects; it does not check that the album holds
 * the photo.
 */
export async function coverUpdate(
  folderDrive: Drive,
  options: CoverUpdateOptions,
): Promise<CoverChange | undefined> {
  const text = await readRecord(folderDrive, {
    path: FOLDER_PATH,
    log: options.log,
    timeoutMs: options.timeoutMs,
    maxBytes: MAX_FOLDER_BYTES,
  });
  if (text === null) return undefined;
  const folder = parseVersionOneFolder(text);
  if (folder === undefined) return undefined;
  const cover = readCoverKey(folder.cover);
  if (cover === undefined) return options.current === undefined ? undefined : {};
  return cover === options.current ? undefined : { cover };
}

function parseVersionOneFolder(text: string): { [key: string]: unknown } | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isTextJSON(parsed) || Array.isArray(parsed)) return undefined;
  if (parsed.version !== 1) return undefined;
  return parsed;
}

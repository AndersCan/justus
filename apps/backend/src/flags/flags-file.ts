/**
 * The `/flags.json` file a reporter keeps in its own album drive, and the pure
 * steps that read it: validate each entry, drop dismissed ones, and list the
 * rest for the Admin. No I/O here; callers pass the file text or parsed JSON in.
 */
import { isHexKey } from "../membership/records.ts";
import { isFlagReason, isRecord } from "./is-flag.ts";
import type { Flag, FlagReason } from "@justus/core";

export const FLAGS_PATH = "/flags.json";
export const FLAG_NOTE_MAX = 500;
/** Most entries a reporter's file keeps; the first added drop first. */
export const FLAGS_KEEP_MAX = 200;
const FLAG_ID_MAX = 128;
const PHOTO_ID_MAX = 256;

/** One entry as stored in a reporter's file. */
export interface StoredFlag {
  about: { driveKey: string; photoId?: string };
  reason: FlagReason;
  note?: string;
  at: number;
}

export interface FlagsFile {
  version: 1;
  flags: Record<string, StoredFlag>;
}

/** One reporter's file, with the name the Admin sees for that reporter. */
export interface FlagSourceFile {
  from: { driveKey: string; name: string };
  file: FlagsFile;
}

export interface AddFlagOptions {
  file: FlagsFile;
  id: string;
  about: { driveKey: string; photoId?: string };
  reason: FlagReason;
  note: string | undefined;
  at: number;
}

export interface CollectFlagsOptions {
  files: readonly FlagSourceFile[];
  dismissed: ReadonlySet<string>;
  /** The name shown for a drive key; unknown drives give "". */
  nameOf: (driveKey: string) => string;
}

interface ParseStoredFlagOptions {
  id: string;
  value: unknown;
}

interface ToFlagOptions {
  id: string;
  from: { driveKey: string; name: string };
  entry: StoredFlag;
  nameOf: (driveKey: string) => string;
}

export function emptyFlagsFile(): FlagsFile {
  return { version: 1, flags: {} };
}

/** Trims a note to the cap; a missing or blank note becomes undefined. */
export function capNote(note: string | undefined): string | undefined {
  if (note === undefined) return undefined;
  const trimmed = note.trim();
  if (trimmed === "") return undefined;
  const capped = Array.from(trimmed).slice(0, FLAG_NOTE_MAX);
  return capped.join("");
}

function parseStoredFlag(options: ParseStoredFlagOptions): StoredFlag | undefined {
  const { id, value } = options;
  if (id === "" || id.length > FLAG_ID_MAX) return undefined;
  if (!isRecord(value)) return undefined;
  const about = value.about;
  if (!isRecord(about)) return undefined;
  const driveKey = about.driveKey;
  if (typeof driveKey !== "string" || !isHexKey(driveKey)) return undefined;
  const photoId = about.photoId;
  const isPhotoIdValid =
    photoId === undefined || (typeof photoId === "string" && photoId.length <= PHOTO_ID_MAX);
  if (!isPhotoIdValid) return undefined;
  const reason = value.reason;
  if (!isFlagReason(reason)) return undefined;
  const at = value.at;
  if (typeof at !== "number" || !Number.isFinite(at)) return undefined;
  const rawNote = typeof value.note === "string" ? value.note : undefined;
  const note = capNote(rawNote);
  return {
    about: {
      driveKey: driveKey.toLowerCase(),
      ...(typeof photoId === "string" ? { photoId } : {}),
    },
    reason,
    ...(note === undefined ? {} : { note }),
    at,
  };
}

/**
 * Parses a reporter's parsed JSON. Anything that is not a version 1 file is
 * empty; a malformed entry is skipped and the rest still count.
 */
export function parseFlagsFile(raw: unknown): FlagsFile {
  if (!isRecord(raw)) return emptyFlagsFile();
  const isVersionOne = raw.version === 1;
  const flagsValue = raw.flags;
  if (!isVersionOne || !isRecord(flagsValue)) return emptyFlagsFile();
  const flags: Record<string, StoredFlag> = {};
  for (const [id, value] of Object.entries(flagsValue)) {
    const entry = parseStoredFlag({ id, value });
    if (entry !== undefined) flags[id] = entry;
  }
  return { version: 1, flags };
}

/** Parses the file text. Missing or unreadable text is an empty file. */
export function parseFlagsText(text: string | undefined): FlagsFile {
  if (text === undefined) return emptyFlagsFile();
  try {
    const parsed: unknown = JSON.parse(text);
    return parseFlagsFile(parsed);
  } catch {
    return emptyFlagsFile();
  }
}

export function serializeFlagsFile(file: FlagsFile): string {
  return JSON.stringify({ version: 1, flags: file.flags });
}

/**
 * The file with one more entry under `id`, the note capped. An id already in
 * the file leaves the file unchanged, so no entry is overwritten. The new entry
 * goes first and the last one drops: the order they were added in, not `at`,
 * which a phone whose clock runs behind gets wrong.
 */
export function addFlag(options: AddFlagOptions): FlagsFile {
  const { file, id, about, reason, note, at } = options;
  if (Object.hasOwn(file.flags, id)) return file;
  const cappedNote = capNote(note);
  const entry: StoredFlag = {
    about: {
      driveKey: about.driveKey.toLowerCase(),
      ...(about.photoId === undefined ? {} : { photoId: about.photoId }),
    },
    reason,
    ...(cappedNote === undefined ? {} : { note: cappedNote }),
    at,
  };
  const kept = Object.entries({ [id]: entry, ...file.flags }).slice(0, FLAGS_KEEP_MAX);
  return { version: 1, flags: Object.fromEntries(kept) };
}

function toFlag(options: ToFlagOptions): Flag {
  const { id, from, entry, nameOf } = options;
  const aboutKey = entry.about.driveKey;
  const aboutPhotoId = entry.about.photoId;
  return {
    id,
    from,
    about: {
      driveKey: aboutKey,
      name: nameOf(aboutKey),
      ...(aboutPhotoId === undefined ? {} : { photoId: aboutPhotoId }),
    },
    reason: entry.reason,
    ...(entry.note === undefined ? {} : { note: entry.note }),
    at: entry.at,
  };
}

/**
 * The Admin's list: every valid flag from every file, minus dismissed ids, newest
 * first. When two files hold the same id, the first file listed wins.
 */
export function collectFlags(options: CollectFlagsOptions): Flag[] {
  const { files, dismissed, nameOf } = options;
  const collected: Flag[] = [];
  const seenIds = new Set<string>();
  for (const source of files) {
    const reporterKey = source.from.driveKey.toLowerCase();
    const from = { driveKey: reporterKey, name: source.from.name };
    for (const [id, entry] of Object.entries(source.file.flags)) {
      if (dismissed.has(id) || seenIds.has(id)) continue;
      seenIds.add(id);
      collected.push(toFlag({ id, from, entry, nameOf }));
    }
  }
  return collected.sort((first, second) => second.at - first.at);
}

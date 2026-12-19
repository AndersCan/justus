/**
 * The `/flags.json` file a reporter keeps in its own album drive, and the pure
 * steps that read it: validate each entry, drop dismissed ones, and list the
 * rest for the Admin. No I/O here; callers pass the file text in.
 */
import { isHexKey } from "../membership/records.ts";
import type { Flag, FlagReason } from "@justus/core";

export const FLAGS_PATH = "/flags.json";
export const FLAG_NOTE_MAX = 500;
export const FLAG_REASONS: readonly FlagReason[] = [
  "sexual",
  "violence",
  "harassment",
  "spam",
  "other",
];
const FLAG_ID_MAX = 128;
const PHOTO_ID_MAX = 256;

/** One entry as stored in a reporter's file; `from` and names are added on read. */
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

export function emptyFlagsFile(): FlagsFile {
  return { version: 1, flags: {} };
}

export function isFlagReason(value: unknown): value is FlagReason {
  return typeof value === "string" && (FLAG_REASONS as readonly string[]).includes(value);
}

/** Trims a note to the cap; a missing or blank note becomes undefined. */
export function capNote(note: unknown): string | undefined {
  if (typeof note !== "string") return undefined;
  const trimmed = note.trim();
  if (trimmed === "") return undefined;
  return Array.from(trimmed).slice(0, FLAG_NOTE_MAX).join("");
}

function validStored(id: string, value: unknown): StoredFlag | null {
  if (id === "" || id.length > FLAG_ID_MAX) return null;
  if (typeof value !== "object" || value === null) return null;
  const v = value as Record<string, unknown>;
  const about = v.about as Record<string, unknown> | undefined;
  if (typeof about !== "object" || about === null) return null;
  if (typeof about.driveKey !== "string" || !isHexKey(about.driveKey)) return null;
  if (about.photoId !== undefined && (typeof about.photoId !== "string" || about.photoId.length > PHOTO_ID_MAX)) return null;
  if (!isFlagReason(v.reason)) return null;
  if (typeof v.at !== "number" || !Number.isFinite(v.at)) return null;
  const note = capNote(v.note);
  return {
    about: {
      driveKey: about.driveKey.toLowerCase(),
      ...(typeof about.photoId === "string" ? { photoId: about.photoId } : {}),
    },
    reason: v.reason,
    ...(note === undefined ? {} : { note }),
    at: v.at,
  };
}

/**
 * Parses a reporter's file. A missing, unreadable or wrong-version file is empty;
 * a malformed entry is skipped and the rest still count.
 */
export function parseFlagsFile(text: string | null | undefined): FlagsFile {
  if (typeof text !== "string") return emptyFlagsFile();
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return emptyFlagsFile();
  }
  if (typeof raw !== "object" || raw === null) return emptyFlagsFile();
  const r = raw as Record<string, unknown>;
  if (r.version !== 1 || typeof r.flags !== "object" || r.flags === null) return emptyFlagsFile();
  const out: Record<string, StoredFlag> = {};
  for (const [id, value] of Object.entries(r.flags as Record<string, unknown>)) {
    const entry = validStored(id, value);
    if (entry) out[id] = entry;
  }
  return { version: 1, flags: out };
}

export function serializeFlagsFile(file: FlagsFile): string {
  return JSON.stringify({ version: 1, flags: file.flags });
}

/** The file with one more entry; an id already present is replaced. */
export function addStoredFlag(file: FlagsFile, id: string, entry: StoredFlag): FlagsFile {
  return { version: 1, flags: { ...file.flags, [id]: entry } };
}

export interface FlagSource {
  /** The drive key the file was read from (the reporter). */
  driveKey: string;
  /** The file text, or null when the drive has none. */
  text: string | null | undefined;
}

/**
 * The Admin's list: every valid flag from every source, minus dismissed ids, newest
 * first. `nameOf` gives the name shown for a drive key; unknown names are "".
 */
export function collectFlags(
  sources: readonly FlagSource[],
  dismissed: ReadonlySet<string>,
  nameOf: (driveKey: string) => string,
): Flag[] {
  const out: Flag[] = [];
  const seen = new Set<string>();
  for (const source of sources) {
    const from = source.driveKey.toLowerCase();
    const file = parseFlagsFile(source.text);
    for (const [id, entry] of Object.entries(file.flags)) {
      if (dismissed.has(id) || seen.has(id)) continue;
      seen.add(id);
      out.push({
        id,
        from: { driveKey: from, name: nameOf(from) },
        about: {
          driveKey: entry.about.driveKey,
          name: nameOf(entry.about.driveKey),
          ...(entry.about.photoId === undefined ? {} : { photoId: entry.about.photoId }),
        },
        reason: entry.reason,
        ...(entry.note === undefined ? {} : { note: entry.note }),
        at: entry.at,
      });
    }
  }
  return out.sort((a, b) => b.at - a.at);
}

/**
 * A Viewer's ask to add photos: `/add-photos-ask.json` on the Viewer's own
 * album drive. The Admin's phone already watches every Viewer's drive, so it
 * reads the ask from there.
 */
import { isHexKey, isTextJSON } from "./records";
import type { Drive } from "../ports/drive-store";

export const DRIVE_PATH_ADD_ASK = "/add-photos-ask.json";
const MAX_ASK_BYTES = 4096;

/** The repo's error tuple: `[reason, null]` on failure. */
export type AskResult = [{ reason: string }, null] | [null, undefined];

/** When the Viewer asked, or undefined for a missing or malformed file. */
export function parseAddAsk(text: string | null): { askedAt: number } | undefined {
  if (text === null) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isTextJSON(parsed) || Array.isArray(parsed)) return undefined;
  const { askedAt } = parsed;
  if (typeof askedAt !== "number" || !Number.isFinite(askedAt) || askedAt <= 0) return undefined;
  return { askedAt };
}

/** Viewer: writes the ask into the Viewer's own drive in the album. */
export async function writeAddAsk(drive: Drive, options: { at: number }): Promise<AskResult> {
  try {
    await drive.put(DRIVE_PATH_ADD_ASK, Buffer.from(JSON.stringify({ askedAt: options.at })));
    return [null, undefined];
  } catch (thrown: unknown) {
    return [{ reason: thrown instanceof Error ? thrown.message : String(thrown) }, null];
  }
}

/** Viewer: takes the ask off the Viewer's own drive; nothing happens when there is none. */
export async function removeAddAsk(drive: Drive): Promise<AskResult> {
  try {
    await drive.del(DRIVE_PATH_ADD_ASK);
    return [null, undefined];
  } catch (thrown: unknown) {
    return [{ reason: thrown instanceof Error ? thrown.message : String(thrown) }, null];
  }
}

/** A Viewer's ask from their drive, or undefined when there is none (or it cannot be read yet). Never rejects. */
export async function readAddAsk(drive: Drive): Promise<{ askedAt: number } | undefined> {
  try {
    const text = await drive.readSmall(DRIVE_PATH_ADD_ASK, MAX_ASK_BYTES, { timeoutMs: 2_000 });
    return parseAddAsk(text ?? null);
  } catch {
    return undefined;
  }
}

/**
 * Admin: the asks to add photos put away for now, on the Admin's own album
 * drive. Viewer key (lowercase hex) → the `askedAt` of that ask. Ben's phone
 * reads it from the Admin's drive; no name or text is read from it.
 */
export const DRIVE_PATH_PUT_AWAY_ASKS = "/put-away-asks.json";
const MAX_PUT_AWAY_BYTES = 65_536;

export type PutAwayAsks = Record<string, number>;

export interface PutAwayEntryInput {
  key: string;
  askedAt: unknown;
}

/** One stored put-away entry as `[lower-case key, askedAt]`; a bad key or `askedAt` gives none. */
export function putAwayEntry(options: PutAwayEntryInput): [string, number] | undefined {
  const { key, askedAt } = options;
  const validKey = isHexKey(key);
  const validAt = typeof askedAt === "number" && Number.isFinite(askedAt) && askedAt > 0;
  return validKey && validAt ? [key.toLowerCase(), askedAt] : undefined;
}

/** The put-away asks in `text`; a missing, malformed, oversized or other-version file counts as none. Bad entries are skipped. */
export function parsePutAwayAsks(text: string | undefined): PutAwayAsks {
  if (text === undefined) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return {};
  }
  if (!isTextJSON(parsed) || parsed.version !== 1) return {};
  const { asks } = parsed;
  if (!isTextJSON(asks)) return {};
  const out: PutAwayAsks = {};
  for (const [key, askedAt] of Object.entries(asks)) {
    const entry = putAwayEntry({ key, askedAt });
    if (entry) out[entry[0]] = entry[1];
  }
  return out;
}

export interface PruneWaitingPutAwayOptions {
  keep: (key: string, askedAt: number) => boolean;
}

/**
 * Whether a put-away entry is still needed. It is, while its ask is the one in `asks`. It is also kept while
 * the Viewer's drive has not been read (not open, and no ask known), since its ask may still be waiting.
 * Otherwise the ask is gone or was replaced, and the entry is dropped.
 */
export interface KeepsPutAwayEntryOptions {
  askedAt: number;
  asks: ReadonlyMap<string, number>;
  isOpen: (key: string) => boolean;
}

export function keepsPutAwayEntry(key: string, options: KeepsPutAwayEntryOptions): boolean {
  const known = options.asks.get(key);
  if (known === options.askedAt) return true;
  return known === undefined && !options.isOpen(key);
}

/** The put-away asks still needed: an entry that is no longer needed is dropped, so stale entries never fill the file. */
export function pruneWaitingPutAway(
  asks: PutAwayAsks,
  options: PruneWaitingPutAwayOptions,
): PutAwayAsks {
  const kept: PutAwayAsks = {};
  for (const [key, askedAt] of Object.entries(asks)) {
    if (options.keep(key, askedAt)) kept[key] = askedAt;
  }
  return kept;
}

/** The bytes of the put-away file holding `asks`, as written. */
function putAwayFileBytes(asks: PutAwayAsks): Buffer {
  return Buffer.from(JSON.stringify({ version: 1, asks }));
}

/** Whether `asks` fit in the put-away file under the read cap, so a reader never sees the file as too big to read. */
export function putAwayFits(asks: PutAwayAsks): boolean {
  return putAwayFileBytes(asks).byteLength < MAX_PUT_AWAY_BYTES;
}

/**
 * Admin: writes the put-away asks to the Admin's own album drive. Refuses, and writes nothing,
 * when they would not fit under the read cap: no put-away ask is ever dropped.
 */
export async function writePutAwayAsks(drive: Drive, asks: PutAwayAsks): Promise<AskResult> {
  if (!putAwayFits(asks)) return [{ reason: "the list of put-away asks is full" }, null];
  try {
    await drive.put(DRIVE_PATH_PUT_AWAY_ASKS, putAwayFileBytes(asks));
    return [null, undefined];
  } catch (thrown: unknown) {
    return [{ reason: thrown instanceof Error ? thrown.message : String(thrown) }, null];
  }
}

export type PutAwayRead = { ok: true; asks: PutAwayAsks } | { ok: false; reason: string };

/** Viewer's view of the Admin's put-away asks. A missing file is none; a read that throws is an error, never none. */
export async function readPutAwayAsks(drive: Drive): Promise<PutAwayRead> {
  try {
    // A peer that is not connected must resolve as an error, not hang the read.
    const text = await drive.readSmall(DRIVE_PATH_PUT_AWAY_ASKS, MAX_PUT_AWAY_BYTES, {
      timeoutMs: 2_000,
    });
    return { ok: true, asks: parsePutAwayAsks(text) };
  } catch (thrown: unknown) {
    return { ok: false, reason: thrown instanceof Error ? thrown.message : String(thrown) };
  }
}

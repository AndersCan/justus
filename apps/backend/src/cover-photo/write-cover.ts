import { MAX_FOLDER_BYTES } from "../albums/keyring.ts";
import { errText } from "../p2p-log.ts";
import type { Drive, OpenResult } from "../ports/drive-store";

const FOLDER_PATH = "/folder.json";

interface WriteCoverOptions {
  /** The Cover photo as `readCoverKey` gives it; unset takes the mark off. */
  cover: string | undefined;
}

/**
 * Admin: sets or removes the album's `cover` in `/folder.json`, keeping every other field. The caller checks `options.cover`
 * with `readCoverKey` and runs one album change at a time. A missing, oversized or non-object file is an error and is never
 * created, since it also holds the album's keys; text that would exceed `MAX_FOLDER_BYTES` is refused. Never rejects.
 */
export function writeCover(
  folderDrive: Drive,
  options: WriteCoverOptions,
): Promise<OpenResult<void>> {
  return writeCoverNow(folderDrive, options).catch((error: unknown): OpenResult<void> => [
    new Error(`cover: write failed: ${errText(error)}`),
    null,
  ]);
}

async function writeCoverNow(
  folderDrive: Drive,
  options: WriteCoverOptions,
): Promise<OpenResult<void>> {
  const [problem, fields] = parseFolder(await folderDrive.readSmall(FOLDER_PATH, MAX_FOLDER_BYTES));
  if (problem !== null) return [problem, null];
  if (isMarked(fields, { cover: options.cover })) return [null, undefined];
  const bytes = Buffer.from(JSON.stringify(withCover(fields, { cover: options.cover })), "utf8");
  if (bytes.length > MAX_FOLDER_BYTES) {
    return [new Error(`cover: the new /folder.json is over ${MAX_FOLDER_BYTES} bytes`), null];
  }
  await folderDrive.put(FOLDER_PATH, bytes);
  return [null, undefined];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The fields of a `/folder.json` that is a JSON object with `version` 1; the error text names no part of the file. */
function parseFolder(text: string | undefined): OpenResult<Record<string, unknown>> {
  if (text === undefined) return [new Error("cover: /folder.json is missing or too large"), null];
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [new Error("cover: /folder.json is not JSON"), null];
  }
  if (!isPlainObject(parsed)) return [new Error("cover: /folder.json is not a JSON object"), null];
  if (parsed.version !== 1) return [new Error("cover: /folder.json has no version 1"), null];
  return [null, parsed];
}

interface CoverFieldOptions {
  cover: string | undefined;
}

/** Whether the file already names `options.cover`: a key equal to it, or no key when `options.cover` is unset. */
function isMarked(fields: Record<string, unknown>, options: CoverFieldOptions): boolean {
  if (options.cover === undefined) return !("cover" in fields);
  return fields.cover === options.cover;
}

function withCover(
  fields: Record<string, unknown>,
  options: CoverFieldOptions,
): Record<string, unknown> {
  const next = { ...fields };
  if (options.cover === undefined) {
    delete next.cover;
  } else {
    next.cover = options.cover;
  }
  return next;
}

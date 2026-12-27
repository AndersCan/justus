import { readJsonFile, writeJsonFile } from "../json-file.ts";
import { isTextJSON } from "../membership/records.ts";
import type { Drive } from "../ports/drive-store.ts";
import type { Files } from "../ports/files.ts";
import { errText } from "../p2p-log.ts";
import type { MadeFile } from "./format-asker.ts";
import type { OriginalRef } from "./open-original.ts";

/** The most bytes of photos this phone converted only for other phones. */
export const CACHE_BYTES = 200_000_000;
/** A file sent this short ago stays: clearing it would cut off the phone that fetches it. */
export const SENT_LATELY_MS = 10_000;

const READS_END_MS = 2_000;

/** Which drive of an album: the one a converted file is in. */
export interface MadeDrive {
  folderId: string;
  driveKey: string;
}

interface MadeRecord extends MadeDrive {
  /** `photoKeyOf` the original. */
  photo: string;
  path: string;
  bytes: number;
  /** In this phone's own drive, so it can be offered to others. */
  isOwn: boolean;
  /** This phone's page shows it, as the only copy of the photo here. */
  isForPage: boolean;
  usedAt: number;
  offeredAt?: number;
}

export interface MadeFilesDeps {
  fs: Files;
  /** The list of converted files: `name` in the folder `dir`. It must outlive the app's cache. */
  dir: string;
  name: string;
  now(): number;
  /** The open drive, or undefined when this phone no longer has that album. */
  driveOf(at: MadeDrive): Promise<Drive | undefined>;
  /** Whether Download all is on for an album: a file deleted there would come straight back. */
  isDownloadAll(folderId: string): boolean;
  /** Fewer than `CACHE_BYTES`, for tests. */
  limitBytes?: number;
}

export interface KeepOptions {
  file: MadeFile;
  isOwn: boolean;
  /** This phone's page shows it. */
  isForPage: boolean;
}

export interface FindOptions {
  /** For another phone: only a file in this phone's own drive. Else it is for this phone's page, and is kept as such. */
  isOwn?: true;
}

/** Which original: the drive of whoever added it, and its id there. */
export interface PhotoAt {
  driveKey: string;
  id: string;
}

export interface DropDeletedOptions {
  isDeleted(photo: PhotoAt): Promise<boolean>;
}

/**
 * The converted photos on this phone: one for each photo. One this phone's page shows is kept like any photo. The
 * others were made for other phones only and take 200 MB at most.
 */
export interface MadeFiles {
  /** Whether the file for this phone's page is whole here. */
  isKept(photo: OriginalRef): Promise<boolean>;
  /** The converted file of a photo when it is whole here, and counts it as used now. */
  find(photo: OriginalRef, options?: FindOptions): Promise<MadeFile | undefined>;
  /** Remembers a new file, deletes an older one of the same photo, then the longest unused of those for other phones over 200 MB. */
  keep(photo: OriginalRef, options: KeepOptions): Promise<void>;
  /** Another phone was just told to fetch this file, so it counts as sent now. */
  offered(file: MadeFile): void;
  /** Deletes every file but those sent in the last 10 s and those the page shows in an album with Download all on. Returns the bytes freed. */
  empty(): Promise<number>;
  /** Deletes the files of photos that left the album, also one sent just now. One that is being read stays until the next call. */
  dropDeleted(folderId: string, options: DropDeletedOptions): Promise<void>;
  /** Forgets the files of albums that are no longer on this phone: their drives went with them. */
  forgetAlbums(isGone: (folderId: string) => boolean): void;
  /** What `empty` deletes, when nothing was sent lately. */
  bytes(): number;
  /** Of an album's files that `empty` leaves: with Download all on, those the page shows. */
  bytesKept(folderId: string): number;
}

/** One name for an original on this phone, also after a restart. */
export function photoKeyOf(photo: OriginalRef): string {
  return `${photo.folderId}/${photo.drive.key}/${photo.id}`;
}

/** The original a `photoKeyOf` names. */
function photoAt(photoKey: string): PhotoAt {
  const [driveKey = "", id = ""] = photoKey.split("/").slice(-2);
  return { driveKey, id };
}

export function createMadeFiles(deps: MadeFilesDeps): MadeFiles {
  const { fs, dir, name, now, limitBytes = CACHE_BYTES } = deps;
  const file = `${dir}/${name}`;
  let records = readRecords(readJsonFile(fs, file, name));
  let lastChange: Promise<unknown> = Promise.resolve();

  function save(): void {
    try {
      writeJsonFile(fs, dir, file, records);
    } catch (error: unknown) {
      console.error(`[justus] ${name} not saved: ${errText(error)}`);
    }
  }

  /** One change at a time, so that no file is counted or deleted twice. */
  function inTurn<T>(change: () => Promise<T>): Promise<T> {
    const done = lastChange.then(change);
    lastChange = done.catch(() => {});
    return done;
  }

  function forget(record: MadeRecord): void {
    records = records.filter((other) => other !== record);
  }

  /** Bytes freed; 0 for a file that stays because it is being sent or read, or could not be deleted. */
  async function drop(record: MadeRecord): Promise<number> {
    const { path } = record;
    const drive = await deps.driveOf(record);
    if (drive === undefined) {
      forget(record);
      return 0;
    }
    const wasSent = await drive.sentWithin(path, SENT_LATELY_MS);
    const freed = await drive.bytesHere(path);
    const { offeredAt = -Infinity } = record;
    if (wasSent || now() - offeredAt < SENT_LATELY_MS) return 0;
    const cleared = await drive.clearWhenIdle(path, { timeoutMs: READS_END_MS });
    if (cleared === "busy") return 0;
    forget(record);
    return freed;
  }

  async function dropAll(chosen: readonly MadeRecord[]): Promise<number> {
    let freed = 0;
    for (const record of chosen) {
      freed += await drop(record).catch((error: unknown) => {
        console.error(`[justus] a converted photo not deleted: ${errText(error)}`);
        return 0;
      });
    }
    return freed;
  }

  async function dropGone(record: MadeRecord): Promise<void> {
    const drive = await deps.driveOf(record);
    const cleared = await drive?.clearWhenIdle(record.path, { timeoutMs: READS_END_MS });
    if (cleared !== "busy") forget(record);
  }

  async function dropLongestUnused(kept: MadeRecord): Promise<void> {
    const forOthers = records.filter(({ isForPage }) => !isForPage);
    const oldestFirst = forOthers.toSorted((one, other) => one.usedAt - other.usedAt);
    for (const record of oldestFirst) {
      if (sumBytes(records.filter(({ isForPage }) => !isForPage)) <= limitBytes) return;
      if (record !== kept) await dropAll([record]);
    }
  }

  function mayEmpty({ isForPage, folderId }: MadeRecord): boolean {
    return !isForPage || !deps.isDownloadAll(folderId);
  }

  async function openRecord(record: MadeRecord): Promise<MadeFile | undefined> {
    const drive = await deps.driveOf(record);
    const isHere = drive !== undefined && (await drive.has(record.path));
    return isHere ? { drive, path: record.path, bytes: record.bytes } : undefined;
  }

  return {
    async isKept(photo) {
      const key = photoKeyOf(photo);
      const known = records.find((record) => record.isForPage && record.photo === key);
      return known !== undefined && (await openRecord(known).catch(() => undefined)) !== undefined;
    },
    find: (photo, options: FindOptions = {}) =>
      inTurn(async () => {
        const key = photoKeyOf(photo);
        const known = records.filter((record) => record.photo === key);
        const usable = options.isOwn ? known.filter((record) => record.isOwn) : known;
        for (const record of usable.toReversed()) {
          const found = await openRecord(record).catch(() => undefined);
          if (found === undefined) continue;
          record.usedAt = now();
          record.isForPage ||= options.isOwn !== true;
          save();
          return found;
        }
        return undefined;
      }),
    keep: (photo, options: KeepOptions) =>
      inTurn(async () => {
        const { drive, path } = options.file;
        const key = photoKeyOf(photo);
        // The page goes on showing the photo when a newer file takes the place of the one it had.
        const wasForPage = records.some((record) => record.isForPage && record.photo === key);
        const kept: MadeRecord = {
          photo: key,
          folderId: photo.folderId,
          driveKey: drive.key,
          path,
          bytes: options.file.bytes,
          isOwn: options.isOwn,
          isForPage: options.isForPage || wasForPage,
          usedAt: now(),
        };
        records = [...records.filter((record) => !isSameFile(record, options.file)), kept];
        save();
        await dropAll(records.filter((record) => record !== kept && record.photo === kept.photo));
        await dropLongestUnused(kept);
        save();
      }),
    offered(made) {
      const record = records.find((known) => isSameFile(known, made));
      if (record !== undefined) record.offeredAt = now();
    },
    empty: () =>
      inTurn(async () => {
        const freed = await dropAll(records.filter(mayEmpty));
        save();
        return freed;
      }),
    dropDeleted: (folderId, options: DropDeletedOptions) =>
      inTurn(async () => {
        for (const record of records.filter((known) => known.folderId === folderId)) {
          if (await options.isDeleted(photoAt(record.photo))) await dropGone(record);
        }
        save();
      }),
    forgetAlbums(isGone) {
      const kept = records.filter(({ folderId }) => !isGone(folderId));
      if (kept.length === records.length) return;
      records = kept;
      save();
    },
    bytes: () => sumBytes(records.filter(mayEmpty)),
    bytesKept: (folderId) =>
      sumBytes(records.filter((record) => record.folderId === folderId && !mayEmpty(record))),
  };
}

function sumBytes(records: readonly MadeRecord[]): number {
  return records.reduce((total, record) => total + record.bytes, 0);
}

function isSameFile(record: MadeRecord, file: MadeFile): boolean {
  return record.driveKey === file.drive.key && record.path === file.path;
}

function readRecords(saved: unknown): MadeRecord[] {
  return Array.isArray(saved) ? saved.flatMap(readRecord) : [];
}

function readRecord(saved: unknown): MadeRecord[] {
  if (!isTextJSON(saved)) return [];
  const { photo, folderId, driveKey, path, bytes, usedAt } = saved;
  if (typeof photo !== "string" || typeof folderId !== "string") return [];
  if (typeof driveKey !== "string" || typeof path !== "string") return [];
  if (typeof bytes !== "number" || typeof usedAt !== "number") return [];
  const isOwn = saved.isOwn === true;
  const isForPage = saved.isForPage === true;
  return [{ photo, folderId, driveKey, path, bytes, usedAt, isOwn, isForPage }];
}

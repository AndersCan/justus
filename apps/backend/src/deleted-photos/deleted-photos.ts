/**
 * On a person's computer: what the person added and then deleted, or the Admin took out, stays here
 * as plain files for 30 days, for who did not mean it. The album shows it no longer, and nobody gets
 * it. Decision in docs/adr/0009-a-person-has-devices.md.
 */
import type { SavedPhotos } from "@justus/core";
import { syncFile, syncFolder } from "../json-file";
import type { KeptJsonFile } from "../kept-json-file";
import { errText, type P2pLog } from "../p2p-log";
import { sharedOutName } from "../photos/copy-out";
import { idOf } from "../photos/copy-own-photo";
import { DRIVE_PATH_PHOTOS, DRIVE_PATH_THUMBS } from "../photos/gallery";
import type { DeletedEntry, Drive, DriveEntry, RangeStream } from "../ports/drive-store";
import type { Files, Paths } from "../ports/files";
import type { DeletedList, KeptPhoto, KeptPhotos, LeftFile } from "./deleted-list";
import { countOn } from "./end-date";

export const DELETED_PHOTO_KEPT_MS = 30 * 24 * 60 * 60_000;
/** The longest wait for a next part of a file. All of it is on this computer. */
const READ_WAIT_MS = 5_000;
/** Without a limit the list would grow for ever. A photo beyond it that is still on a drive only stays another 30 days. */
const MAX_ENDED = 5_000;

export interface DeletedPhotosPorts {
  /** Holds only the files of this list. */
  dir: string;
  kept: KeptJsonFile<DeletedList>;
  files: Pick<
    Files,
    | "closeSync"
    | "createReadStream"
    | "existsSync"
    | "fsyncSync"
    | "mkdirSync"
    | "openSync"
    | "readdirSync"
    | "renameSync"
    | "rmSync"
    | "statSync"
  >;
  paths: Pick<Paths, "join">;
  digest(text: string): string;
  /** The digest of what is in a file. */
  hashFile(path: string): Promise<string>;
  /** Whether the disk has room for a file this big. */
  hasRoom(bytes: number): boolean;
  /** Writes the stream to the path and answers with the byte count. */
  writeFile(source: RangeStream, to: string): Promise<number>;
  changed(): void;
  now(): number;
  log: P2pLog;
}

export interface DeletedFromAlbum {
  album: string;
  /** The person's drive in the album as it is now. */
  live: Drive;
  /** The version of it at which this computer looked last. Unset the first time. */
  since?: number | undefined;
  /** Opens the drive as it was at a version. Throws when it cannot. */
  openAt(version: number): Promise<Drive>;
  release(drive: Drive): Promise<void>;
  /** Every path that stays on the drive: the others go. */
  paths: ReadonlySet<string>;
  /** Ids of the person's photos that the Admin took out. */
  removedIds: ReadonlySet<string>;
}

interface SaveToOptions {
  dir: string;
  /** Left out: all of them. */
  ids?: readonly string[] | undefined;
}

export interface DeletedPhotos {
  /** Puts aside what was deleted. False: something could not be read or written, so nothing may be cleared yet. */
  keep(deleted: DeletedFromAlbum): Promise<boolean>;
  /** Newest first. */
  list(): KeptPhotos;
  /** Copies the photos to a folder of the person. */
  saveTo(options: SaveToOptions): Promise<SavedPhotos>;
  /** Deletes the photos whose time is over, and old files that are in no list. */
  endOld(): void;
}

/** What the file is called in the person's folder. An original can be of a kind Justus doesn't know. */
function nameOf(entry: DriveEntry): string {
  const name = sharedOutName(entry);
  const [extension] = /\.[a-z0-9]+$/.exec(entry.path) ?? [];
  return extension === undefined ? name : name.slice(0, name.lastIndexOf(".")) + extension;
}

type Deleted = DriveEntry & { version?: number };

async function photosIn(drive: Drive): Promise<DriveEntry[]> {
  const entries: DriveEntry[] = [];
  for await (const entry of drive.list(DRIVE_PATH_PHOTOS, { wait: false })) entries.push(entry);
  return entries;
}

export function createDeletedPhotos(ports: DeletedPhotosPorts): DeletedPhotos {
  const { dir, kept, files, paths, log } = ports;

  /** Every photo that the drive had when this computer looked last, or that was deleted since. */
  async function seenBefore(deleted: DeletedFromAlbum): Promise<DeletedEntry[]> {
    const { live, since, openAt, release } = deleted;
    if (since === undefined) return [];
    const seen = new Map<string, DeletedEntry>();
    const old = await openAt(since);
    try {
      const entries = await photosIn(old);
      for (const entry of entries) seen.set(entry.path, { ...entry, version: since });
    } finally {
      await release(old);
    }
    // Photos can come and go between two looks.
    const options = { dir: DRIVE_PATH_PHOTOS, timeoutMs: READ_WAIT_MS };
    const gone = await live.deletedSince(since, options);
    for (const entry of gone) seen.set(entry.path, entry);
    return [...seen.values()];
  }

  /** What was deleted, and what the Admin took out. That is still on the drive: it has no version. */
  async function deletedIn(deleted: DeletedFromAlbum): Promise<Deleted[]> {
    const { live, paths: staying, removedIds } = deleted;
    const listed = await photosIn(live);
    const removed = listed.filter((entry) => removedIds.has(idOf(entry)));
    // An original that was added again has a new path, and is still in the album.
    const contents = new Set(listed.map(({ metadata }) => metadata.sha256));
    const seen = await seenBefore(deleted);
    const gone = seen.filter(({ path, metadata: { sha256 } }) => {
      const isAddedAgain = sha256 !== undefined && contents.has(sha256);
      return !staying.has(path) && !isAddedAgain;
    });
    return [...removed, ...gone];
  }

  interface WriteOptions {
    from: Drive;
    /** Its name in the folder. */
    file: string;
  }

  /** False when not all of it is here. Throws when the disk does not take it. */
  async function write(drivePath: string, options: WriteOptions): Promise<boolean> {
    const { from, file } = options;
    const read = await from.readRange(drivePath, {
      start: 0,
      end: Infinity,
      timeoutMs: READ_WAIT_MS,
    });
    if (read.kind !== "open") return false;
    const target = paths.join(dir, file);
    const part = `${target}.part`;
    try {
      const written = await ports.writeFile(read.stream, part);
      if (written !== read.size) throw new Error(`${written} of ${read.size} bytes`);
      // The album's bytes are cleared after this.
      syncFile(files, part);
      files.renameSync(part, target);
      syncFolder(files, dir);
      return true;
    } catch (thrown: unknown) {
      read.stream.destroy();
      files.rmSync(part, { force: true });
      throw thrown;
    }
  }

  interface PutAsideOptions {
    album: string;
    drives: readonly Drive[];
    id: string;
    /** All of it is on this computer, so one that cannot be read now can be read later. */
    isSurelyHere: boolean;
  }

  /** False when it could not be read, and it is not known whether it is here. */
  async function putAside(entry: DriveEntry, options: PutAsideOptions): Promise<boolean> {
    const { album, drives, id } = options;
    const name = nameOf(entry);
    const file = `${id}${name.slice(name.lastIndexOf("."))}`;
    const thumbName = `${id}.thumb.jpg`;
    const thumbPath = `${DRIVE_PATH_THUMBS}/${idOf(entry)}.jpg`;
    let isWritten = false;
    let hasThumb = false;
    for (const from of drives) {
      isWritten ||= await write(entry.path, { from, file });
      hasThumb ||= await write(thumbPath, { from, file: thumbName }).catch(() => false);
    }
    if (!isWritten) {
      if (options.isSurelyHere) throw new Error("not read in time");
      log("computer.deletedNotRead", { photo: id.slice(0, 8) });
      return false;
    }
    const photo: KeptPhoto = {
      id,
      name,
      album,
      isVideo: file.endsWith(".mp4"),
      file,
      ...(hasThumb ? { thumb: thumbName } : {}),
      endsAt: ports.now() + DELETED_PHOTO_KEPT_MS,
      countedAt: ports.now(),
    };
    const before = kept.load();
    kept.save({ ...before, photos: [photo, ...before.photos] });
    return true;
  }

  interface KeepOneOptions {
    deleted: DeletedFromAlbum;
    id: string;
  }

  /** Whether all of it is on this computer. "unknown" is tried. */
  async function whereIs(entry: DriveEntry, options: { drives: readonly Drive[] }) {
    const { path, size: bytes } = entry;
    const answers = await Promise.all(options.drives.map((d) => d.wholeHere(path, { bytes })));
    if (answers.includes("here")) return "here";
    return answers.includes("unknown") ? "unknown" : "notHere";
  }

  /** Opens the drive as it was, puts the photo aside and closes it. False: its bytes may be here and are not kept yet. */
  async function keepOne(entry: Deleted, options: KeepOneOptions): Promise<boolean> {
    const { deleted, id } = options;
    const { album, live, openAt, release } = deleted;
    const old = entry.version === undefined ? undefined : await openAt(entry.version);
    try {
      const drives = old ? [old, live] : [live];
      const where = await whereIs(entry, { drives });
      if (where === "notHere") return true;
      if (!ports.hasRoom(entry.size)) throw new Error("no room");
      files.mkdirSync(dir, { recursive: true });
      const isSurelyHere = where === "here";
      const isKept = await putAside(entry, { album, drives, id, isSurelyHere });
      if (isKept) ports.changed();
      return isKept;
    } finally {
      if (old) await release(old);
    }
  }

  async function keepAll(deleted: DeletedFromAlbum): Promise<boolean> {
    const ended = new Set(kept.load().ended);
    let isAllKept = true;
    for (const entry of await deletedIn(deleted)) {
      const id = ports.digest(`${deleted.live.key}:${entry.path}`).slice(0, 32);
      if (ended.has(id) || kept.load().photos.some((photo) => photo.id === id)) continue;
      // One that cannot be read or has no room does not hold up the others.
      const isKept = await keepOne(entry, { deleted, id }).catch((thrown: unknown) => {
        log("error", { where: "computer.keepDeleted", err: errText(thrown) });
        return false;
      });
      if (!isKept) isAllKept = false;
    }
    return isAllKept;
  }

  function filesOf(photo: KeptPhoto): string[] {
    return [photo.file, ...(photo.thumb ? [photo.thumb] : [])];
  }

  interface CopyOptions {
    target: string;
  }

  /** One changed in place, as a photo that was turned, can still be as big as before. */
  async function isCopyOf(source: string, options: CopyOptions): Promise<boolean> {
    const { target } = options;
    if (files.statSync(source).size !== files.statSync(target).size) return false;
    return (await ports.hashFile(source)) === (await ports.hashFile(target));
  }

  /** Never a file the person has: they can have changed it. Undefined when this photo is there already. */
  async function freeTarget(photo: KeptPhoto, options: SaveToOptions): Promise<string | undefined> {
    const source = paths.join(dir, photo.file);
    const end = photo.name.lastIndexOf(".");
    const [stem, extension] = [photo.name.slice(0, end), photo.name.slice(end)];
    for (let count = 1; ; count += 1) {
      const number = count === 1 ? "" : ` (${count})`;
      const target = paths.join(options.dir, `${stem}${number}${extension}`);
      if (!files.existsSync(target)) return target;
      if (await isCopyOf(source, { target })) return undefined;
    }
  }

  async function copyTo(options: SaveToOptions): Promise<SavedPhotos> {
    const { ids } = options;
    const photos = kept.load().photos.filter(({ id }) => ids?.includes(id) ?? true);
    let saved = 0;
    files.mkdirSync(options.dir, { recursive: true });
    for (const photo of photos) {
      const part = paths.join(options.dir, `${photo.name}.part`);
      try {
        const target = await freeTarget(photo, options);
        if (target === undefined) {
          saved += 1;
          continue;
        }
        const source = files.createReadStream(paths.join(dir, photo.file));
        await ports.writeFile(source as unknown as RangeStream, part);
        files.renameSync(part, target);
        saved += 1;
      } catch (thrown: unknown) {
        files.rmSync(part, { force: true });
        log("error", { where: "computer.saveDeleted", err: errText(thrown) });
      }
    }
    return { saved, failed: (ids ?? photos).length - saved };
  }

  interface EndLeftFilesOptions {
    /** The files that were left at the last look. */
    before: readonly LeftFile[];
  }

  /** Deletes the files that are in no list and whose time is over; answers with those that stay. */
  function endLeftFiles(photos: KeptPhotos, options: EndLeftFilesOptions): LeftFile[] {
    if (!files.existsSync(dir)) return [];
    const now = ports.now();
    const listed = new Set(photos.flatMap(filesOf));
    const dates = new Map(options.before.map((each) => [each.file, each]));
    // Counted from the first look: when it was written says nothing under a clock that was wrong.
    const fromNow = { endsAt: now + DELETED_PHOTO_KEPT_MS };
    const stay: LeftFile[] = [];
    for (const file of files.readdirSync(dir)) {
      if (listed.has(file)) continue;
      const date = countOn(dates.get(file) ?? fromNow, { now });
      if (date.endsAt <= now) files.rmSync(paths.join(dir, file), { force: true });
      else stay.push({ file, ...date });
    }
    return stay;
  }

  let copying: Promise<unknown> = Promise.resolve();

  return {
    async keep(deleted) {
      try {
        return await keepAll(deleted);
      } catch (thrown: unknown) {
        log("error", { where: "computer.keepDeleted", err: errText(thrown) });
        return false;
      }
    },
    list: () => kept.load().photos,
    saveTo(options) {
      // One after the other: two would write the same files.
      const copied = copying.then(() => copyTo(options));
      copying = copied.catch(() => {});
      return copied;
    },
    endOld() {
      const now = ports.now();
      const { photos: before, ended, left: leftBefore } = kept.load();
      const photos = before.map((photo) => ({ ...photo, ...countOn(photo, { now }) }));
      const over = photos.filter(({ endsAt }) => endsAt <= now);
      const stay = photos.filter((photo) => !over.includes(photo));
      try {
        for (const file of over.flatMap(filesOf)) {
          files.rmSync(paths.join(dir, file), { force: true });
        }
        const left = endLeftFiles(stay, { before: leftBefore });
        if (photos.length + left.length + leftBefore.length === 0) return;
        const allEnded = [...over.map(({ id }) => id), ...ended];
        kept.save({ photos: stay, ended: allEnded.slice(0, MAX_ENDED), left });
        // Also for the days that the others have left.
        if (photos.length > 0) ports.changed();
      } catch (thrown: unknown) {
        log("error", { where: "computer.endDeleted", err: errText(thrown) });
      }
    },
  };
}

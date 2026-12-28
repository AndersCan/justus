/**
 * On a person's computer: what the person added and then deleted, or the Admin took out, stays here
 * as plain files for 30 days, for who did not mean it. The album shows it no longer, and nobody gets
 * it. Decision in docs/adr/0009-a-person-has-devices.md.
 */
import type { SavedPhotos } from "@justus/core";
import type { KeptJsonFile } from "../kept-json-file";
import { errText, type P2pLog } from "../p2p-log";
import { sharedOutName } from "../photos/copy-out";
import { idOf } from "../photos/copy-own-photo";
import { DRIVE_PATH_PHOTOS, DRIVE_PATH_THUMBS } from "../photos/gallery";
import type { Drive, DriveEntry, RangeStream } from "../ports/drive-store";
import type { Files, Paths } from "../ports/files";
import type { KeptPhoto, KeptPhotos } from "./deleted-list";

export const DELETED_PHOTO_KEPT_MS = 30 * 24 * 60 * 60_000;
/** The longest wait for a next part of a file. All of it is on this computer. */
const READ_WAIT_MS = 5_000;

export interface DeletedPhotosPorts {
  /** Holds only the files of this list. */
  dir: string;
  kept: KeptJsonFile<KeptPhotos>;
  files: Pick<Files, "createReadStream" | "existsSync" | "mkdirSync" | "renameSync" | "rmSync">;
  paths: Pick<Paths, "join">;
  digest(text: string): string;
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
  /** The same drive when this computer last held all of it. */
  before?: Drive;
  /** Ids of the person's photos that the Admin took out. */
  removedIds: ReadonlySet<string>;
  /** Asked with every path the drive has now: the album itself ends, and is kept whole. */
  isEnded(paths: ReadonlySet<string>): boolean;
}

interface SaveToOptions {
  dir: string;
  /** Left out: all of them. */
  ids?: readonly string[] | undefined;
}

export interface DeletedPhotos {
  /** Puts aside what was deleted. False: something could not be written, so nothing may be cleared yet. */
  keep(deleted: DeletedFromAlbum): Promise<boolean>;
  /** Newest first. */
  list(): KeptPhotos;
  /** Copies the photos to a folder of the person. */
  saveTo(options: SaveToOptions): Promise<SavedPhotos>;
  /** Deletes the photos whose time is over. */
  endOld(): void;
}

async function photosIn(drive: Drive): Promise<DriveEntry[]> {
  const entries: DriveEntry[] = [];
  for await (const entry of drive.list(DRIVE_PATH_PHOTOS, { wait: false })) entries.push(entry);
  return entries;
}

export function createDeletedPhotos(ports: DeletedPhotosPorts): DeletedPhotos {
  const { dir, kept, files, paths, log } = ports;

  /** What the drive had and has no longer, and what the Admin took out. */
  async function deletedIn(deleted: DeletedFromAlbum): Promise<DriveEntry[]> {
    const { live, before, removedIds, isEnded } = deleted;
    const here = new Set<string>();
    for await (const { path } of live.list("/", { wait: false })) here.add(path);
    if (isEnded(here)) return [];
    const removed =
      removedIds.size === 0
        ? []
        : (await photosIn(live)).filter((entry) => removedIds.has(idOf(entry)));
    const gone = before ? (await photosIn(before)).filter(({ path }) => !here.has(path)) : [];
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
      files.renameSync(part, target);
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
  }

  async function putAside(entry: DriveEntry, options: PutAsideOptions): Promise<void> {
    const { album, drives, id } = options;
    const name = sharedOutName(entry);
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
      log("computer.deletedNotHere", { photo: id.slice(0, 8) });
      return;
    }
    const photo: KeptPhoto = {
      id,
      name,
      album,
      isVideo: file.endsWith(".mp4"),
      file,
      ...(hasThumb ? { thumb: thumbName } : {}),
      endsAt: ports.now() + DELETED_PHOTO_KEPT_MS,
    };
    kept.save([photo, ...kept.load()]);
  }

  /** Whether all of it is on this computer. "unknown" is tried. */
  async function isHere(entry: DriveEntry, options: { drives: readonly Drive[] }) {
    const { path, size: bytes } = entry;
    const answers = await Promise.all(options.drives.map((d) => d.wholeHere(path, { bytes })));
    return answers.some((answer) => answer !== "notHere");
  }

  async function keepAll(deleted: DeletedFromAlbum): Promise<boolean> {
    const { album, live, before } = deleted;
    const entries = await deletedIn(deleted);
    const drives = before ? [before, live] : [live];
    let isChanged = false;
    for (const entry of entries) {
      const id = ports.digest(`${live.key}:${entry.path}`).slice(0, 32);
      if (kept.load().some((photo) => photo.id === id)) continue;
      if (!(await isHere(entry, { drives }))) continue;
      if (!ports.hasRoom(entry.size)) throw new Error("no room");
      files.mkdirSync(dir, { recursive: true });
      await putAside(entry, { album, drives, id });
      isChanged = true;
    }
    if (isChanged) ports.changed();
    return true;
  }

  function filesOf(photo: KeptPhoto): string[] {
    return [photo.file, ...(photo.thumb ? [photo.thumb] : [])];
  }

  return {
    async keep(deleted) {
      try {
        return await keepAll(deleted);
      } catch (thrown: unknown) {
        log("error", { where: "computer.keepDeleted", err: errText(thrown) });
        return false;
      }
    },
    list: () => kept.load(),
    async saveTo(options) {
      const { ids } = options;
      const photos = kept.load().filter(({ id }) => ids?.includes(id) ?? true);
      let saved = 0;
      files.mkdirSync(options.dir, { recursive: true });
      for (const photo of photos) {
        const target = paths.join(options.dir, photo.name);
        const part = `${target}.part`;
        try {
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
    },
    endOld() {
      const photos = kept.load();
      const over = photos.filter(({ endsAt }) => endsAt <= ports.now());
      if (over.length === 0) return;
      try {
        for (const file of over.flatMap(filesOf)) {
          files.rmSync(paths.join(dir, file), { force: true });
        }
        kept.save(photos.filter((photo) => !over.includes(photo)));
        ports.changed();
      } catch (thrown: unknown) {
        log("error", { where: "computer.endDeleted", err: errText(thrown) });
      }
    },
  };
}

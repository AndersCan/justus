/**
 * The drive of an album whose Admin lost their phone, as it was when this device first followed the new one. The lost
 * phone can start before it hears that it was replaced, and act as the Admin once more: nothing it writes then
 * counts, until its no. After its yes the photos it had not sent before come too. Decision in
 * docs/adr/0011-a-lost-phone.md, rule 10.
 */
import { DRIVE_PATH_FOLDER, DRIVE_PATH_MEMBERS, DRIVE_PATH_VIEWERS } from "../membership/join";
import { DRIVE_PATH_PHOTOS, DRIVE_PATH_THUMBS } from "../photos/gallery";
import type { Drive } from "../ports/drive-store";

export interface FreezePorts {
  /** The version saved with the album, 0 when none is yet; undefined while the Admin's phone counts as theirs. */
  frozenAt(): number | undefined;
  save(version: number): void;
  /** Whether the lost phone itself said yes to the one that took its place. */
  isAgreed(): boolean;
  openAt(version: number): Promise<Drive>;
  release(copy: Drive): void;
}

export interface FreezableDrive {
  /** `live`, or while the Admin's phone counts as lost what it held then. */
  drive: Drive;
  live: Drive;
  /** The Admin's phone may be lost now, or be theirs again: whoever watches the drive reads it again then. */
  mayHaveChanged(): void;
  close(): void;
}

const READS = [
  "readSmall",
  "readBytes",
  "download",
  "has",
  "wholeHere",
  "bytesHere",
  "readRange",
  "copyTo",
  "clearWhenIdle",
  "writtenAt",
] as const;

/** The photo a file is of, also when it is the small copy. */
function photoOf(path: string): string | undefined {
  const dir = [DRIVE_PATH_PHOTOS, DRIVE_PATH_THUMBS].find((each) => path.startsWith(`${each}/`));
  return dir && path.slice(dir.length + 1).split(/[./]/)[0];
}

async function pathsIn(entries: ReturnType<Drive["list"]>): Promise<Set<string>> {
  const paths = new Set<string>();
  for await (const { path } of entries) paths.add(path);
  return paths;
}

async function photosIn(drive: Drive): Promise<Set<string | undefined>> {
  return new Set([...(await pathsIn(drive.list(DRIVE_PATH_PHOTOS)))].map(photoOf));
}

interface FrozenCopy {
  version: number;
  opening: Promise<Drive>;
  opened?: Drive;
  /** The photos in it, asked for once the lost phone said yes. */
  listing?: Promise<Set<string | undefined>>;
  photos?: Set<string | undefined>;
}

/** Who is in the album and what it is called: the version kept has these, so the album still opens. */
const LISTS = [DRIVE_PATH_MEMBERS, DRIVE_PATH_VIEWERS, DRIVE_PATH_FOLDER];

export function freezableDrive(live: Drive, ports: FreezePorts): FreezableDrive {
  const listeners = new Set<() => void>();
  let copy: FrozenCopy | undefined;
  let looking: Promise<number | undefined> | undefined;

  /** Undefined while no version of the drive is here: the first one that comes is the one kept. */
  async function keptVersion(): Promise<number | undefined> {
    const saved = ports.frozenAt();
    if (saved !== 0) return saved;
    // A newer version can be known here of which nobody sent the rest.
    looking ??= live.wholeVersion(DRIVE_PATH_PHOTOS, LISTS).finally(() => {
      looking = undefined;
    });
    const version = await looking;
    if (version !== undefined && ports.frozenAt() === 0) ports.save(version);
    return ports.frozenAt() || undefined;
  }

  function close(): void {
    void copy?.opening.then(ports.release, () => undefined);
    copy = undefined;
  }

  /** What reads go through. Throws when the copy does not open: never the live drive instead. */
  async function source(): Promise<Drive> {
    const version = await keptVersion();
    if (version === undefined) return live;
    if (copy?.version !== version) {
      close();
      copy = { version, opening: ports.openAt(version) };
    }
    const mine = copy;
    try {
      mine.opened = await mine.opening;
    } catch (error) {
      if (copy === mine) copy = undefined;
      throw error;
    }
    if (ports.isAgreed()) {
      mine.listing ??= photosIn(mine.opened);
      mine.listing.catch(() => (mine.listing = undefined));
      mine.photos = await mine.listing;
    }
    return mine.opened;
  }

  /** After a yes, a photo that was not there then is read live. */
  function isLate(path: string): boolean {
    const photo = photoOf(path);
    return photo !== undefined && copy?.photos !== undefined && !copy.photos.has(photo);
  }

  async function* list(...asked: Parameters<Drive["list"]>): ReturnType<Drive["list"]> {
    const from = await source();
    yield* from.list(...asked);
    if (from === live || !ports.isAgreed()) return;
    for await (const entry of live.list(...asked)) if (isLate(entry.path)) yield entry;
  }

  const reads = READS.map((name) => {
    const read = async (path: string, ...rest: unknown[]) => {
      const then = await source();
      const from = isLate(path) ? live : then;
      return Reflect.apply(from[name], from, [path, ...rest]);
    };
    return [name, read];
  });
  const whileLost: Partial<Drive> = {
    ...Object.fromEntries(reads),
    list,
    version: () => ports.frozenAt() || live.version(),
    deletedSince: async () => [],
    /** The reads before it opened the copy. */
    createReadStream(path) {
      if (isLate(path)) return live.createReadStream(path);
      if (!copy?.opened) throw new Error("the drive from before the phone was lost is not open");
      return copy.opened.createReadStream(path);
    },
    /** Nothing goes from this device meanwhile. */
    clearDeleted: async () => [null, { paths: await pathsIn(list("/", { wait: false })) }],
  };

  function onChange(listener: () => void): () => void {
    const off = live.onChange(listener);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      off();
    };
  }

  const drive = new Proxy(live, {
    get(target, name) {
      if (name === "onChange") return onChange;
      const read: unknown =
        ports.frozenAt() === undefined ? undefined : Reflect.get(whileLost, name);
      return read ?? Reflect.get(target, name);
    },
  });
  const state = () => (ports.frozenAt() === undefined ? "live" : `frozen ${ports.isAgreed()}`);
  /** At once, before anything newer comes. */
  const keep = () => void keptVersion().catch(() => undefined);
  let before = state();
  keep();

  return {
    drive,
    live,
    mayHaveChanged() {
      const now = state();
      if (now === before) return;
      before = now;
      if (now === "live") close();
      keep();
      for (const listener of listeners) listener();
    },
    close,
  };
}

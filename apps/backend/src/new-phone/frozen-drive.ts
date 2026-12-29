/**
 * The drive of an album whose Admin lost their phone, as it was when this device first followed the new one. The lost
 * phone can start before it hears that it was replaced, and act as the Admin once more: nothing it writes then
 * counts, until its no. After its yes the photos it had not sent before come too. Decision in
 * docs/adr/0011-a-lost-phone.md, rule 10.
 */
import { DRIVE_PATH_PHOTOS, DRIVE_PATH_THUMBS } from "../photos/gallery";
import type { Drive } from "../ports/drive-store";

export interface FreezePorts {
  /** The version saved with the album, 0 when nothing of the drive has come yet; undefined while the Admin's phone counts as theirs. */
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

/** How long a list waits for the part of the copy that a connected phone may have. */
const INDEX_WAIT_MS = 5_000;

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

/** Undefined while part of the list is not here: that part can name a photo too. */
async function photosIn(drive: Drive): Promise<Set<string | undefined> | undefined> {
  const paths = pathsIn(drive.list(DRIVE_PATH_PHOTOS, { wait: false }));
  return paths.then(
    (found) => new Set([...found].map(photoOf)),
    () => undefined,
  );
}

interface FrozenCopy {
  version: number;
  opening: Promise<Drive>;
  opened?: Drive;
  /** Its whole index is here. */
  isWhole?: boolean;
  /** Ends listening for the parts that still come. */
  stop?: () => void;
  /** The photos in it, asked for once the lost phone said yes. */
  listing?: ReturnType<typeof photosIn>;
  photos?: Set<string | undefined>;
}

export function freezableDrive(live: Drive, ports: FreezePorts): FreezableDrive {
  const listeners = new Set<() => void>();
  let copy: FrozenCopy | undefined;

  /**
   * The newest version this device knows of at the follow, also when part of it is still to come: that part comes
   * later, and until then a read goes through an older one. Undefined while nothing of the drive has come.
   */
  function keptVersion(): number | undefined {
    const version = live.version();
    // Version 1 is an empty drive.
    if (ports.frozenAt() === 0 && version > 1) ports.save(version);
    return ports.frozenAt() || undefined;
  }

  function tell(): void {
    for (const listener of listeners) listener();
  }

  function open(version: number): FrozenCopy {
    async function opening(): Promise<Drive> {
      const opened = await ports.openAt(version);
      mine.stop = opened.onChange(tell);
      return opened;
    }
    const mine: FrozenCopy = { version, opening: opening() };
    return mine;
  }

  function close(): void {
    const old = copy;
    copy = undefined;
    const release = (opened: Drive) => {
      old?.stop?.();
      ports.release(opened);
    };
    void old?.opening.then(release, () => undefined);
  }

  /** What reads go through. Throws when the copy does not open: never the live drive instead. */
  async function source(): Promise<Drive> {
    const version = keptVersion();
    if (version === undefined) return live;
    if (copy?.version !== version) {
      close();
      copy = open(version);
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
      mine.photos = await mine.listing;
      if (!mine.photos) mine.listing = undefined;
    }
    return mine.opened;
  }

  /** After a yes, a photo that was not there then is read live. */
  function isLate(path: string): boolean {
    const photo = photoOf(path);
    return photo !== undefined && copy?.photos !== undefined && !copy.photos.has(photo);
  }

  /** What the lost phone wrote later can be on no phone that is here: only after its yes that is asked for too. */
  async function fetchIndex(options: Parameters<Drive["fetchIndex"]>[0]) {
    const from = await source();
    const kept = await from.fetchIndex(options);
    if (from === live || kept === "timedOut") return kept;
    if (copy?.opened === from) copy.isWhole = true;
    // Told at once: what was written later may never come. `stats` then gives another length, so that is fetched next.
    if (!ports.isAgreed() || kept === "fetched") return kept;
    return live.fetchIndex(options);
  }

  async function* list(...asked: Parameters<Drive["list"]>): ReturnType<Drive["list"]> {
    const from = await source();
    const [dir, options] = asked;
    if (from === live || options?.wait === false) yield* from.list(...asked);
    else {
      // The rest of the copy can be on no phone that ever comes again: a list that waits for it would not end.
      if (live.stats().peers > 0) await fetchIndex({ timeoutMs: INDEX_WAIT_MS });
      yield* from.list(dir, { wait: false, older: true });
    }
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
    fetchIndex,
    version: () => ports.frozenAt() || live.version(),
    stats() {
      const { length, peers } = live.stats();
      const isLiveNext = ports.isAgreed() && copy?.isWhole;
      return { length: isLiveNext ? length : ports.frozenAt() || length, peers };
    },
    deletedSince: async () => [],
    /** The reads before it opened the copy. */
    createReadStream(path) {
      if (isLate(path)) return live.createReadStream(path);
      if (!copy?.opened) throw new Error("the drive from before the phone was lost is not open");
      return copy.opened.createReadStream(path);
    },
    /** Nothing goes from this device meanwhile. */
    clearDeleted: () =>
      pathsIn(list("/", { wait: false })).then(
        (paths) => [null, { paths }],
        (error: Error) => [error, null],
      ),
  };

  /** Until its yes nothing the lost phone writes is read, so it is no news either. */
  function isSilent(): boolean {
    return ports.frozenAt() !== undefined && copy?.opened !== undefined && !ports.isAgreed();
  }

  function onChange(listener: () => void): () => void {
    const off = live.onChange(() => {
      if (!isSilent()) listener();
    });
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
  let before = state();
  // At once, before anything newer comes.
  keptVersion();

  return {
    drive,
    live,
    mayHaveChanged() {
      const now = state();
      if (now === before) return;
      before = now;
      if (now === "live") close();
      keptVersion();
      tell();
    },
    close,
  };
}

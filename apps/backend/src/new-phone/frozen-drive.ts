/**
 * The drive of an album whose Admin lost their phone, as it was when this device first followed the new one. The lost
 * phone can start before it hears that it was replaced, and act as the Admin once more: nothing it writes then
 * counts, until its no. After its yes the photos it had not sent before come too. Decision in
 * docs/adr/0011-a-lost-phone.md, rule 10.
 */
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

function isPhoto(path: string): boolean {
  return [DRIVE_PATH_PHOTOS, DRIVE_PATH_THUMBS].some((dir) => `${path}/`.startsWith(`${dir}/`));
}

async function pathsIn(entries: ReturnType<Drive["list"]>): Promise<Set<string>> {
  const paths = new Set<string>();
  for await (const { path } of entries) paths.add(path);
  return paths;
}

interface FrozenCopy {
  version: number;
  opening: Promise<Drive>;
  opened?: Drive;
  /** What it lists, known once the lost phone said yes. */
  paths?: Set<string>;
}

export function freezableDrive(live: Drive, ports: FreezePorts): FreezableDrive {
  const listeners = new Set<() => void>();
  let copy: FrozenCopy | undefined;

  /** Undefined also while nothing of the drive ever came here: the first version that does is the one kept. */
  function version(): number | undefined {
    const saved = ports.frozenAt();
    if (saved !== 0) return saved;
    const now = live.version();
    if (now === 0) return undefined;
    ports.save(now);
    return now;
  }

  function close(): void {
    void copy?.opening.then(ports.release, () => undefined);
    copy = undefined;
  }

  /** Throws when the copy does not open: never the live drive instead. */
  async function frozen(at: number): Promise<Drive> {
    if (copy?.version !== at) {
      close();
      copy = { version: at, opening: ports.openAt(at) };
    }
    const mine = copy;
    try {
      mine.opened = await mine.opening;
    } catch (error) {
      if (copy === mine) copy = undefined;
      throw error;
    }
    if (ports.isAgreed()) mine.paths ??= await pathsIn(mine.opened.list("/"));
    return mine.opened;
  }

  /** After a yes, a photo that was not there then is read live. */
  function isLate(path: string): boolean {
    return copy?.paths !== undefined && isPhoto(path) && !copy.paths.has(path);
  }

  async function* list(at: number, ...asked: Parameters<Drive["list"]>): ReturnType<Drive["list"]> {
    yield* (await frozen(at)).list(...asked);
    if (!ports.isAgreed()) return;
    for await (const entry of live.list(...asked)) if (isLate(entry.path)) yield entry;
  }

  function readsAt(at: number): Partial<Drive> {
    const reads = READS.map((name) => {
      const read = async (path: string, ...rest: unknown[]) => {
        const then = await frozen(at);
        const from = isLate(path) ? live : then;
        return Reflect.apply(from[name], from, [path, ...rest]);
      };
      return [name, read];
    });
    return {
      ...Object.fromEntries(reads),
      version: () => at,
      deletedSince: async () => [],
      createReadStream(path) {
        const from = isLate(path) ? undefined : copy?.opened;
        return (from ?? live).createReadStream(path);
      },
      list: (dir, options) => list(at, dir, options),
      /** Nothing goes from this device meanwhile. */
      async clearDeleted() {
        return [null, { paths: await pathsIn(list(at, "/")) }];
      },
    };
  }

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
      const at = version();
      const read: unknown = at === undefined ? undefined : Reflect.get(readsAt(at), name);
      return read ?? Reflect.get(target, name);
    },
  });
  const state = () => (version() === undefined ? "live" : `frozen ${ports.isAgreed()}`);
  let before = state();

  return {
    drive,
    live,
    mayHaveChanged() {
      const now = state();
      if (now === before) return;
      before = now;
      if (now === "live") close();
      for (const listener of listeners) listener();
    },
    close,
  };
}

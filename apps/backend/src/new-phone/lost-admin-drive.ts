/**
 * The drive of an album whose Admin lost their phone, as the album still goes by it. The lost phone can start before
 * it hears that a new one took its place, and act as the Admin once more. What it wrote before counts, and nothing
 * after: no delete, no hand-over, nobody taken out. Decision in docs/adr/0011-a-lost-phone.md, rule 10.
 */
import { DRIVE_PATH_ADMIN } from "../albums/handover";
import { DRIVE_PATH_DELETED } from "../albums/lifecycle";
import {
  DRIVE_PATH_REMOVED as DRIVE_PATH_REMOVED_PEOPLE,
  parseRemovedPeople,
  removedPeopleIn,
} from "../albums/removed-people";
import { DRIVE_PATH_MEMBERS, DRIVE_PATH_VIEWERS } from "../membership/join";
import {
  isTextJSON,
  parseRegistry,
  parseRemoved,
  parseViewers,
  type RegistryFile,
  type ViewersFile,
} from "../membership/records";
import { DRIVE_PATH_REMOVED } from "../photos/gallery";
import type { ClearDeletedOptions, ClearedDeleted, Drive, OpenResult } from "../ports/drive-store";

const NEWEST = { timeoutMs: 5_000, older: false } as const;

type PeopleLists = {
  members: RegistryFile["members"];
  viewers: ViewersFile["viewers"];
};

/** Saved with the album while its Admin's phone counts as lost. */
export type LostAdmin = {
  /** When this device first counted the phone as replaced (ms epoch, its own clock). */
  at: number;
  /** The old phone said yes: whom it let in meanwhile counts too. */
  isAgreed?: true;
  /** The lists then. Their bytes go from this device when a newer version comes. */
  before?: ListsBefore;
  /** The newest version from before the lost phone deleted the album. */
  last?: number;
};

type ListsBefore = PeopleLists & {
  /** The drive keys of whom the Admin had taken out. */
  removed: string[];
};

function listsIn(raw: unknown): ListsBefore | undefined {
  if (!isTextJSON(raw)) return undefined;
  const { members, viewers, removed } = raw;
  return {
    members: parseRegistry(JSON.stringify({ version: 1, members })).members,
    viewers: parseViewers(JSON.stringify({ version: 1, viewers })).viewers,
    removed: parseRemovedPeople(JSON.stringify({ version: 1, keys: removed })),
  };
}

export function parseLostAdmin(raw: unknown): LostAdmin | undefined {
  if (!isTextJSON(raw) || typeof raw.at !== "number") return undefined;
  const { at, isAgreed, last } = raw;
  const before = listsIn(raw.before);
  return {
    at,
    ...(isAgreed === true ? { isAgreed } : {}),
    ...(before ? { before } : {}),
    ...(typeof last === "number" ? { last } : {}),
  };
}

/** Whether something with that date is from before the phone was replaced. Without a date it is not. */
export function isFromBefore(date: unknown, lost: LostAdmin): boolean {
  return typeof date === "number" && date < lost.at;
}

interface GoneOptions {
  key: string;
  /** Who held that drive, when the list says so. */
  identity?: string;
}

export interface LostAdminPorts {
  /** Undefined while the Admin's phone counts as theirs. */
  lost(): LostAdmin | undefined;
  save(lost: LostAdmin): void;
  openAt(version: number): Promise<Drive | undefined>;
  release(copy: Drive): void;
  /** Whether the Admin signed that this person is out, before the phone was replaced. */
  wasTakenOut(options: GoneOptions): boolean;
}

export interface LostAdminDrive {
  drive: Drive;
  /** The Admin's phone may be lost now, or be theirs again: everybody who watches the drive reads it again then. */
  mayHaveChanged(): void;
  readAgain(): void;
  close(): void;
}

type ReadOptions = Parameters<Drive["readSmall"]>[2];

interface ReadListOptions {
  from: Drive;
  lost: LostAdmin;
  maxBytes: number;
  reading: ReadOptions;
}

function dateIn(text: string | undefined): unknown {
  try {
    const parsed: unknown = JSON.parse(text ?? "");
    return isTextJSON(parsed) ? parsed.at : undefined;
  } catch {
    return undefined;
  }
}

interface PeopleOptions {
  now: PeopleLists;
  lost: LostAdmin;
  wasTakenOut(key: string): boolean;
}

function listOf(key: string, lists: PeopleLists): keyof PeopleLists | undefined {
  if (lists.members[key]) return "members";
  return lists.viewers[key] ? "viewers" : undefined;
}

/** Who is in the album: as it was, without whom the Admin took out before, and with whom they let in before. */
export function peopleOfLostAdmin(options: PeopleOptions): PeopleLists {
  const { now, lost, wasTakenOut } = options;
  const before: PeopleLists = lost.before ?? { members: {}, viewers: {} };
  const after: PeopleLists = { members: {}, viewers: {} };
  const lists = [before.members, before.viewers, now.members, now.viewers];
  for (const key of new Set(lists.flatMap((list) => Object.keys(list)))) {
    const was = listOf(key, before);
    const is = listOf(key, now);
    const addedAt = is && now[is][key]?.addedAt;
    const isIn = was
      ? is !== undefined || !wasTakenOut(key)
      : lost.isAgreed || isFromBefore(addedAt, lost);
    if (!isIn) continue;
    // A change of role has no date.
    const list = lost.isAgreed ? (is ?? was) : (was ?? is);
    const member = now.members[key] ?? before.members[key];
    const viewer = now.viewers[key] ?? before.viewers[key];
    if (list === "members" && member) after.members[key] = member;
    if (list === "viewers" && viewer) after.viewers[key] = viewer;
  }
  return after;
}

/** `live` as the album goes by it. The very same while its Admin's phone counts as theirs. */
export function lostAdminDrive(live: Drive, ports: LostAdminPorts): LostAdminDrive {
  const listeners = new Set<() => void>();
  let copy: { version: number; opening: Promise<Drive | undefined> } | undefined;
  let lostBefore = JSON.stringify(stateOf(ports.lost()));
  /** What reads go to: a copy from before the delete once the lost phone deleted the album. */
  let shown = live;
  let checked: { version: number; at: number } | undefined;

  function stateOf(lost: LostAdmin | undefined) {
    return [lost?.at, lost?.isAgreed];
  }

  function copyAt(version: number): Promise<Drive | undefined> {
    if (copy?.version === version) return copy.opening;
    dropCopy();
    const opening = ports.openAt(version).then((opened) => {
      if (opened === undefined && copy?.opening === opening) copy = undefined;
      return opened;
    });
    copy = { version, opening };
    return opening;
  }

  function dropCopy(): void {
    void copy?.opening.then((opened) => opened && ports.release(opened)).catch(() => undefined);
    copy = undefined;
    shown = live;
    checked = undefined;
  }

  /** The lists as they are here now; undefined when they cannot be read. */
  async function listsNow(): Promise<ListsBefore | undefined> {
    try {
      const [members, viewers, removed] = await Promise.all(
        [DRIVE_PATH_MEMBERS, DRIVE_PATH_VIEWERS, DRIVE_PATH_REMOVED_PEOPLE].map((path) =>
          live.readSmall(path, Number.MAX_SAFE_INTEGER, NEWEST),
        ),
      );
      return {
        members: parseRegistry(members ?? null).members,
        viewers: parseViewers(viewers ?? null).viewers,
        removed: parseRemovedPeople(removed ?? null),
      };
    } catch {
      return undefined;
    }
  }

  async function source(): Promise<Drive> {
    const lost = ports.lost();
    if (lost === undefined) return live;
    // Before the note is looked for: what comes meanwhile can bring it.
    const version = live.version();
    if (checked?.version === version && checked.at === lost.at) return shown;
    let note: string | undefined;
    try {
      note = await live.readSmall(DRIVE_PATH_DELETED, Number.MAX_SAFE_INTEGER, NEWEST);
    } catch {
      return shown;
    }
    const isEnded = note !== undefined && !isFromBefore(dateIn(note), lost);
    if (!isEnded && version > 0 && (lost.last !== version || lost.before === undefined)) {
      const before = lost.before ?? (await listsNow());
      const now = ports.lost();
      if (now?.at === lost.at) ports.save({ ...now, before: now.before ?? before, last: version });
    }
    const old = isEnded && lost.last !== undefined ? await copyAt(lost.last) : undefined;
    // Not here yet: looked for again at the next read.
    if (isEnded && lost.last !== undefined && old === undefined) return shown;
    shown = old ?? live;
    checked = { version, at: lost.at };
    return shown;
  }

  async function readList(path: string, options: ReadListOptions): Promise<string | undefined> {
    const { from, lost, maxBytes, reading } = options;
    const [members, viewers] = await Promise.all(
      [DRIVE_PATH_MEMBERS, DRIVE_PATH_VIEWERS].map((each) =>
        from.readSmall(each, maxBytes, reading),
      ),
    );
    if (members === undefined && viewers === undefined && !lost.before) return undefined;
    const now = {
      members: parseRegistry(members ?? null).members,
      viewers: parseViewers(viewers ?? null).viewers,
    };
    const wasTakenOut = (key: string) => ports.wasTakenOut({ key });
    const people = peopleOfLostAdmin({ now, lost, wasTakenOut });
    if (path === DRIVE_PATH_MEMBERS) {
      return JSON.stringify({ version: 1, members: people.members });
    }
    return JSON.stringify({ version: 1, viewers: people.viewers });
  }

  /** Only whom the Admin took out before. */
  function takenOutIn(text: string, lost: LostAdmin): string {
    const were = new Set(lost.before?.removed);
    const kept = removedPeopleIn(text).filter(({ key, identity }) => {
      return were.has(key) || ports.wasTakenOut({ key, ...(identity ? { identity } : {}) });
    });
    return JSON.stringify({ version: 1, keys: kept.map(({ key }) => key), people: kept });
  }

  function deletedPhotosIn(text: string, lost: LostAdmin): string {
    const counted = Object.entries(parseRemoved(text)).filter(([, entry]) => {
      return isFromBefore(entry?.removedAt, lost);
    });
    return JSON.stringify({ version: 1, removed: Object.fromEntries(counted) });
  }

  async function readSmall(path: string, maxBytes: number, reading?: ReadOptions) {
    const from = await source();
    const lost = ports.lost();
    if (lost === undefined) return live.readSmall(path, maxBytes, reading);
    if (path === DRIVE_PATH_MEMBERS || path === DRIVE_PATH_VIEWERS) {
      return readList(path, { from, lost, maxBytes, reading });
    }
    const text = await from.readSmall(path, maxBytes, reading);
    if (text === undefined) return undefined;
    if (path === DRIVE_PATH_DELETED || path === DRIVE_PATH_ADMIN) {
      return isFromBefore(dateIn(text), lost) ? text : undefined;
    }
    if (path === DRIVE_PATH_REMOVED_PEOPLE) return takenOutIn(text, lost);
    if (path === DRIVE_PATH_REMOVED) return deletedPhotosIn(text, lost);
    return text;
  }

  /** Nothing goes from this device because the lost phone deleted the album. */
  async function clearDeleted(options: ClearDeletedOptions): Promise<OpenResult<ClearedDeleted>> {
    const from = await source();
    if (from !== live) {
      const paths = new Set<string>();
      for await (const { path } of from.list("/")) paths.add(path);
      return [null, { paths }];
    }
    const isEnded =
      (await readSmall(DRIVE_PATH_DELETED, Number.MAX_SAFE_INTEGER, {
        timeoutMs: options.timeoutMs,
      })) !== undefined;
    // The note can come at this moment: the next pass knows which one it is.
    const isNew = (paths: ReadonlySet<string>) => !isEnded && paths.has(DRIVE_PATH_DELETED);
    return live.clearDeleted({
      ...options,
      keepsAll: (paths) => !isNew(paths) && options.keepsAll?.(paths) === true,
      beforeClear: async (paths) => {
        return !isNew(paths) && (await options.beforeClear?.(paths)) !== false;
      },
    });
  }

  function readAgain(): void {
    for (const listener of listeners) listener();
  }

  const whileLost: Partial<Drive> = {
    readSmall,
    clearDeleted,
    readBytes: async (path) => (await source()).readBytes(path),
    download: async (path, options) => (await source()).download(path, options),
    has: async (path) => (await source()).has(path),
    wholeHere: async (path, options) => (await source()).wholeHere(path, options),
    bytesHere: async (path) => (await source()).bytesHere(path),
    readRange: async (path, options) => (await source()).readRange(path, options),
    copyTo: async (path, to, options) => (await source()).copyTo(path, to, options),
    clearWhenIdle: async (path, options) => (await source()).clearWhenIdle(path, options),
    writtenAt: async (path) => (await source()).writtenAt(path),
    async *list(dir, options) {
      yield* (await source()).list(dir, options);
    },
    createReadStream: (path) => shown.createReadStream(path),
    version: () => shown.version(),
  };

  function onChange(listener: () => void): () => void {
    const off = live.onChange(listener);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      off();
    };
  }

  // Otherwise everything is the drive's own, at its own pace.
  const drive = new Proxy(live, {
    get(target, name) {
      if (name === "onChange") return onChange;
      const read = Reflect.get(ports.lost() === undefined ? target : whileLost, name);
      return read ?? Reflect.get(target, name);
    },
  });

  return {
    drive,
    mayHaveChanged() {
      const lost = JSON.stringify(stateOf(ports.lost()));
      if (lost === lostBefore) return;
      lostBefore = lost;
      dropCopy();
      readAgain();
    },
    readAgain,
    close: dropCopy,
  };
}

import { writeJsonFile } from "../json-file.ts";
import { isTextJSON } from "../membership/records.ts";
import type { Files } from "../ports/files.ts";

/** One original of an album: `driveKey` is the drive of whoever added it. */
export interface ClearedRef {
  folderId: string;
  driveKey: string;
  id: string;
}

/**
 * The originals this phone cleared or is clearing. Each change is saved before the call returns, or it throws and
 * nothing changed. Being listed never allows a whole photo to be deleted: a power cut can bring back an older list.
 */
export interface ClearedList {
  /** No note is written for it then, and Download all leaves it out. */
  has(ref: ClearedRef): boolean;
  add(refs: readonly ClearedRef[]): void;
  /**
   * Takes one off, to fetch it again. Ignored while it is being cleared, and `has` stays true then: a phone that
   * says again that it has a photo it still deletes could cost the last copy.
   */
  remove(ref: ClearedRef): void;
  /**
   * Every one an earlier run of the app left, for the start: one that is whole on this phone is kept (note back, off
   * the list), what is left of any other is deleted. Never one that this run added.
   */
  owed(): ClearedRef[];
  /** The store still has to give space back; tried again at every start until it does. */
  isCleanupOwed(): boolean;
  setCleanupOwed(isOwed: boolean): void;
}

/** What only the clearing itself does with the list. */
export interface ClearingList extends ClearedList {
  /** `remove` is ignored for these until `letGo`. */
  hold(refs: readonly ClearedRef[]): void;
  letGo(refs: readonly ClearedRef[]): void;
  /** Takes them off because they stay on this phone, held or not. */
  keep(refs: readonly ClearedRef[]): void;
}

export interface ClearedListDeps {
  fs: Files;
  /** Full path of `cleared.json`. */
  file: string;
}

const VERSION = 1;

interface SavedList {
  entries: ReadonlyMap<string, ClearedRef>;
  isCleanupOwed: boolean;
}

const EMPTY: SavedList = { entries: new Map(), isCleanupOwed: false };

function keyOf(ref: ClearedRef): string {
  return `${ref.folderId}\n${ref.driveKey}\n${ref.id}`;
}

/** Entries of one drive are one group, so an id takes little more than its own length. */
function toJson(list: SavedList): unknown {
  const groups = new Map<string, Omit<ClearedRef, "id"> & { ids: string[] }>();
  for (const { folderId, driveKey, id } of list.entries.values()) {
    const name = `${folderId}\n${driveKey}`;
    const group = groups.get(name) ?? { folderId, driveKey, ids: [] };
    group.ids.push(id);
    groups.set(name, group);
  }
  return { version: VERSION, isCleanupOwed: list.isCleanupOwed, groups: [...groups.values()] };
}

function entriesOf(group: unknown): ClearedRef[] | undefined {
  if (!isTextJSON(group)) return undefined;
  const { folderId, driveKey, ids } = group;
  if (typeof folderId !== "string" || typeof driveKey !== "string") return undefined;
  if (!Array.isArray(ids)) return undefined;
  const listed: unknown[] = ids;
  const entries: ClearedRef[] = [];
  for (const id of listed) {
    if (typeof id !== "string") return undefined;
    entries.push({ folderId, driveKey, id });
  }
  return entries;
}

/** Undefined for anything this version did not write. */
function fromJson(text: string): SavedList | undefined {
  const parsed: unknown = JSON.parse(text);
  if (!isTextJSON(parsed) || parsed.version !== VERSION) return undefined;
  if (typeof parsed.isCleanupOwed !== "boolean" || !Array.isArray(parsed.groups)) return undefined;
  const groups: unknown[] = parsed.groups;
  const entries = new Map<string, ClearedRef>();
  for (const group of groups) {
    const found = entriesOf(group);
    if (found === undefined) return undefined;
    for (const entry of found) entries.set(keyOf(entry), entry);
  }
  return { entries, isCleanupOwed: parsed.isCleanupOwed };
}

function isMissing(thrown: unknown): boolean {
  return thrown instanceof Error && "code" in thrown && thrown.code === "ENOENT";
}

/** Undefined for a file that is there and cannot be read or understood. */
function readList(deps: ClearedListDeps): SavedList | undefined {
  try {
    return fromJson(String(deps.fs.readFileSync(deps.file, "utf8")));
  } catch (thrown: unknown) {
    return isMissing(thrown) ? EMPTY : undefined;
  }
}

/** Opens `cleared.json`. A damaged file reads as empty: then nothing is cleared and every photo counts as kept. */
export function createClearedList(deps: ClearedListDeps): ClearingList {
  const { fs, file } = deps;
  const found = readList(deps);
  let list = found ?? EMPTY;
  const earlier = new Set(list.entries.keys());
  const held = new Set<string>();

  function save(next: SavedList): void {
    writeJsonFile(fs, file.slice(0, file.lastIndexOf("/")) || "/", file, toJson(next));
    list = next;
  }

  function saveEntries(change: (entries: Map<string, ClearedRef>) => void): void {
    const entries = new Map(list.entries);
    change(entries);
    save({ ...list, entries });
  }

  function takeOff(keys: readonly string[]): void {
    const listed = keys.filter((key) => list.entries.has(key));
    if (listed.length === 0) return;
    saveEntries((entries) => {
      for (const key of listed) entries.delete(key);
    });
    for (const key of listed) earlier.delete(key);
  }

  if (found === undefined) {
    console.error("[justus] cleared.json is damaged: every photo on it counts as kept");
  }

  return {
    has: (ref) => list.entries.has(keyOf(ref)),
    add(refs) {
      saveEntries((entries) => {
        for (const { folderId, driveKey, id } of refs) {
          const entry = { folderId, driveKey, id };
          entries.set(keyOf(entry), entry);
        }
      });
      for (const ref of refs) earlier.delete(keyOf(ref));
    },
    remove(ref) {
      if (!held.has(keyOf(ref))) takeOff([keyOf(ref)]);
    },
    keep: (refs) => takeOff(refs.map(keyOf)),
    hold(refs) {
      for (const ref of refs) held.add(keyOf(ref));
    },
    letGo(refs) {
      for (const ref of refs) held.delete(keyOf(ref));
    },
    owed: () => [...list.entries.values()].filter((entry) => earlier.has(keyOf(entry))),
    isCleanupOwed: () => list.isCleanupOwed,
    setCleanupOwed(isOwed) {
      if (isOwed !== list.isCleanupOwed) save({ ...list, isCleanupOwed: isOwed });
    },
  };
}

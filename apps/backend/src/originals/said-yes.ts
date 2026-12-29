import type { Clock } from "@mantaq/core";
import { writeJsonFile } from "../json-file.ts";
import { isTextJSON } from "../membership/records.ts";
import { errText, type P2pLog } from "../p2p-log.ts";
import type { Files } from "../ports/files.ts";

/** A photo as a note and `said-yes.json` name it: without its drive. */
export interface NotedPhoto {
  folderId: string;
  id: string;
}

/**
 * A phone may clear its copy on a yes from here, and its note is gone from this phone's view only later. For this
 * long a photo that got a yes counts as on this phone only when this phone leaves.
 */
export const YES_COUNTS_MS = 10 * 60_000;

/**
 * The photos this phone lately told another phone it has. Each counts for `YES_COUNTS_MS`, and for as long again
 * after a start of the app. No time is saved or compared, so a clock that jumps ends nothing early.
 */
export interface SaidYes {
  /** Saved before it returns, or it throws: say no then. */
  add(photos: readonly NotedPhoto[]): void;
  has(photo: NotedPhoto): boolean;
  /** An earlier run may have said yes to photos that could not be read back. */
  isUnknown(): boolean;
  close(): void;
}

export interface SaidYesDeps {
  fs: Files;
  /** Full path of `said-yes.json`. */
  file: string;
  clock: Clock;
  log: P2pLog;
}

const VERSION = 1;

function keyOf({ folderId, id }: NotedPhoto): string {
  return `${folderId}\n${id}`;
}

function toJson(photos: Iterable<NotedPhoto>): unknown {
  const albums: Record<string, string[]> = {};
  for (const { folderId, id } of photos) (albums[folderId] ??= []).push(id);
  return { version: VERSION, albums };
}

/** Undefined for anything this version did not write. */
function fromJson(text: string): NotedPhoto[] | undefined {
  const parsed: unknown = JSON.parse(text);
  if (!isTextJSON(parsed) || parsed.version !== VERSION) return undefined;
  if (!isTextJSON(parsed.albums)) return undefined;
  const photos: NotedPhoto[] = [];
  for (const [folderId, ids] of Object.entries(parsed.albums)) {
    if (!Array.isArray(ids)) return undefined;
    const listed: unknown[] = ids;
    for (const id of listed) {
      if (typeof id !== "string") return undefined;
      photos.push({ folderId, id });
    }
  }
  return photos;
}

/** Undefined for a file that is there and cannot be read or understood. */
function readSaved({ fs, file }: SaidYesDeps): NotedPhoto[] | undefined {
  try {
    return fromJson(String(fs.readFileSync(file, "utf8")));
  } catch (thrown: unknown) {
    const isMissing = thrown instanceof Error && "code" in thrown && thrown.code === "ENOENT";
    return isMissing ? [] : undefined;
  }
}

/** The photos of one yes. A photo that gets another yes moves to that one, so a photo has one end only. */
interface Yes {
  /** By `keyOf`. */
  keys: Set<string>;
  timer: number;
}

/** Opens `said-yes.json`. */
export function createSaidYes(deps: SaidYesDeps): SaidYes {
  const { fs, file, clock, log } = deps;
  const saved = readSaved(deps);
  let isUnknown = saved === undefined;
  /** By `keyOf`. All of them are in the file. */
  let photos = new Map((saved ?? []).map((photo) => [keyOf(photo), photo]));
  /** By `keyOf`: the last yes to each photo. */
  const lastYes = new Map<string, Yes>();
  const running = new Set<Yes>();

  function save(next: Map<string, NotedPhoto>): void {
    writeJsonFile(fs, file.slice(0, file.lastIndexOf("/")) || "/", file, toJson(next.values()));
  }

  function end(yes: Yes): void {
    const { keys } = yes;
    for (const key of keys) lastYes.delete(key);
    photos = new Map([...photos].filter(([key]) => !keys.has(key)));
    try {
      save(photos);
    } catch (thrown: unknown) {
      // Those that ended count once more after the next start.
      log("error", { where: "saidYes.end", err: errText(thrown) });
    }
  }

  function takeOutOfLastYes(key: string): void {
    const yes = lastYes.get(key);
    if (yes === undefined) return;
    yes.keys.delete(key);
    if (yes.keys.size > 0) return;
    clock.clearTimeout(yes.timer);
    running.delete(yes);
  }

  function endLater(keys: ReadonlySet<string>): void {
    const timer = clock.setTimeout(YES_COUNTS_MS, {
      cb: () => {
        running.delete(yes);
        isUnknown = false;
        end(yes);
      },
    });
    const yes: Yes = { keys: new Set(keys), timer };
    running.add(yes);
    for (const key of keys) {
      takeOutOfLastYes(key);
      lastYes.set(key, yes);
    }
  }

  if (isUnknown) log("error", { where: "saidYes.read", err: "said-yes.json is damaged" });
  if (isUnknown || photos.size > 0) endLater(new Set(photos.keys()));

  return {
    add(named) {
      if (named.length === 0) return;
      const added = new Map(
        named.map(({ folderId, id }) => [keyOf({ folderId, id }), { folderId, id }]),
      );
      const next = new Map([...photos, ...added]);
      if (next.size > photos.size) save(next);
      photos = next;
      endLater(new Set(added.keys()));
    },
    has: (photo) => photos.has(keyOf(photo)),
    isUnknown: () => isUnknown,
    close() {
      for (const { timer } of running) clock.clearTimeout(timer);
      running.clear();
    },
  };
}

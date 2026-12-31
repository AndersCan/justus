/**
 * Starting a device over: at the next start everything Justus saved on it goes, its key too, so
 * that it is a new one. It waits for that start because the albums are open until then, and so there
 * is a way back. For a computer that was removed, and a phone that was replaced or refused. Decisions
 * in docs/adr/0009-a-person-has-devices.md and docs/adr/0011-a-lost-phone.md.
 */
import { SHARED_IN_DIR } from "@justus/core";
import { isUnfinishedMove } from "../albums/unfinished-moves";
import { isHexKey, isTextJSON } from "../membership/records";
import type { Files, Paths } from "../ports/files";

/** Its presence asks for it. It goes last, so a start that was cut off is done again. */
const MARKER = "start-over";
/** What goes is moved into such a folder first: that is quick, and all of it is done or none is open. */
const LEFT = "started-over-";
const LEFT_FOLDER = /^started-over-\d+$/;

/** What Justus writes in its folder. Nothing else there goes: the folder can be one the person chose. */
const FOLDERS = ["cache", "corestore"];
/** The person can have a folder of this name too, so only the files that Justus names so go. */
const FILES_IN_FOLDER: Record<string, RegExp> = {
  "deleted-photos": /^[0-9a-f]{32}\.[a-z0-9.]+$/,
  "profile-pictures": /^(own|[0-9a-f]{64})\.jpg(\.tmp)?$/,
  "video-adds": /^[0-9a-f]{64}-/,
};
const JSON_FILES = [
  "blocked",
  "cleared",
  "computer-activity",
  "computer-albums",
  "convert-refusals",
  "converted",
  "deleted-photos",
  "device-meetings",
  "device-prefs",
  "devices",
  "friend-links",
  "friends",
  "handoff",
  "helper",
  "helping",
  "justus",
  "new-phones",
  "no-helper-notice",
  "presence",
  "said-yes",
  "seen",
];

/**
 * Names that a file of the person can have too, and the field that is in each one Justus writes. The other
 * names are nobody else's.
 */
const FIELD_IN: Record<string, string> = {
  blocked: "blocked",
  cleared: "groups",
  "deleted-photos": "photos",
  devices: "people",
  friends: "friends",
  handoff: "bootstrap",
  helper: "answeredAt",
  helping: "admins",
  seen: "known",
};

/** Also "justus.json.last", "justus.json.last.tmp" and "justus.json.damaged-1766900000000", which hold album keys too, but no copy a person made. */
const JSON_FILE = /^([^.]+)\.json(\.last|\.fresh)?(\.tmp|\.damaged-\d+)?$/;

/** Named after the version of the app. Ends in ".tmp" when the app ended while writing it. */
const CRASH_NOTE = /^convert-crash-.*\.json(\.tmp)?$/;

/** What Justus writes in a phone's cache folder. The app empties the other folders there at each start, and Bare has its own in use. */
const CACHE_FOLDERS = ["converting", "photos", "saved-logs", "shared-out", "uploads"];
const CACHE_FILE = /^(upload-.*|justus-log-\d+\.jsonl)$/;

function isInCache(name: string): boolean {
  return CACHE_FOLDERS.includes(name) || CACHE_FILE.test(name);
}

/** Whether Justus saved this in its folder. The lock, the log and the socket of the running program are not saved for anybody. */
export function isSaved(name: string): boolean {
  if (CRASH_NOTE.test(name) || isUnfinishedMove(name)) return true;
  if (FOLDERS.includes(name)) return true;
  const file = jsonFileOf(name);
  return file !== undefined && JSON_FILES.includes(file);
}

/** "friends" for "friends.json" and for each copy of it. */
function jsonFileOf(name: string): string | undefined {
  return JSON_FILE.exec(name)?.[1];
}

interface WrittenOptions {
  /** What `jsonFileOf` says. */
  file: string;
}

/** Whether Justus can have written this, going by what is in it. */
function isWrittenByJustus(json: unknown, options: WrittenOptions): boolean {
  const { file } = options;
  if (file === "converted") {
    return Array.isArray(json) && json.every((each) => isTextJSON(each) && "driveKey" in each);
  }
  if (file === "presence") {
    return isTextJSON(json) && !Array.isArray(json) && Object.keys(json).every(isHexKey);
  }
  const field = FIELD_IN[file];
  return field === undefined || (isTextJSON(json) && field in json);
}

export interface StartOverOptions {
  storageDir: string;
  /** On a phone: it is next to `storageDir` there. */
  cacheDir?: string;
  files: Pick<
    Files,
    | "existsSync"
    | "mkdirSync"
    | "readFileSync"
    | "readdirSync"
    | "renameSync"
    | "rmSync"
    | "writeFileSync"
  >;
  paths: Pick<Paths, "join">;
}

export interface StartOver {
  isAsked(): boolean;
  /** Throws when the disk is full. */
  ask(): void;
  /** Nothing was deleted yet, and nothing will be. */
  cancel(): void;
  /**
   * Puts away what was saved, when that was asked for. Call it before anything in the folder is open. Throws
   * when something cannot be moved: what is left must not be opened then.
   */
  finish(): void;
  /** Deletes what `finish` put away, also what an earlier start left. Throws when something stays. */
  clearLeft(): void;
}

export function createStartOver(options: StartOverOptions): StartOver {
  const { storageDir, cacheDir, files, paths } = options;
  const marker = paths.join(storageDir, MARKER);

  function isAsked(): boolean {
    return files.existsSync(marker);
  }

  function namesIn(dir: string): string[] {
    return files.existsSync(dir) ? files.readdirSync(dir).map(String) : [];
  }

  /** A folder that is not there yet, also when an earlier start was cut off. */
  function newLeft(dir: string): string {
    const taken = namesIn(dir).filter((name) => name.startsWith(LEFT));
    let count = taken.length;
    while (taken.includes(`${LEFT}${count}`)) count += 1;
    return paths.join(dir, `${LEFT}${count}`);
  }

  interface PutAwayOptions {
    /** The folder that holds what was put away. */
    into: string;
    isOurs: (name: string) => boolean;
  }

  function putAway(dir: string, putOptions: PutAwayOptions): void {
    const { into, isOurs } = putOptions;
    const ours = namesIn(dir).filter(isOurs);
    if (ours.length === 0) return;
    const left = newLeft(into);
    files.mkdirSync(left);
    for (const name of ours) files.renameSync(paths.join(dir, name), paths.join(left, name));
  }

  /** A file that is damaged counts as Justus's: it can hold names and keys, and a start over must leave none. */
  function isOurs(name: string): boolean {
    if (!isSaved(name)) return false;
    const file = jsonFileOf(name);
    if (file === undefined) return true;
    let json: unknown;
    try {
      json = JSON.parse(String(files.readFileSync(paths.join(storageDir, name), "utf8")));
    } catch {
      return true;
    }
    return isWrittenByJustus(json, { file });
  }

  function putFilesAway(folder: string): void {
    const names = FILES_IN_FOLDER[folder];
    if (names === undefined) return;
    const dir = paths.join(storageDir, folder);
    putAway(dir, { into: storageDir, isOurs: (name) => names.test(name) });
  }

  function putCacheAway(dir: string): void {
    putAway(dir, { into: dir, isOurs: isInCache });
    // The app made this folder for photos shared to Justus, and can be writing one with a dot in front.
    const isWhole = (name: string) => !name.startsWith(".");
    putAway(paths.join(dir, SHARED_IN_DIR), { into: dir, isOurs: isWhole });
  }

  return {
    isAsked,
    ask() {
      files.writeFileSync(marker, "");
    },
    cancel() {
      files.rmSync(marker, { force: true });
    },
    finish() {
      if (!isAsked()) return;
      putAway(storageDir, { into: storageDir, isOurs });
      for (const folder of Object.keys(FILES_IN_FOLDER)) putFilesAway(folder);
      if (cacheDir !== undefined) putCacheAway(cacheDir);
      files.rmSync(marker, { force: true });
    },
    clearLeft() {
      for (const dir of cacheDir === undefined ? [storageDir] : [storageDir, cacheDir]) {
        for (const name of namesIn(dir).filter((each) => LEFT_FOLDER.test(each))) {
          files.rmSync(paths.join(dir, name), { recursive: true, force: true });
        }
      }
    },
  };
}

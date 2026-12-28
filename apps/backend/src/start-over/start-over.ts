/**
 * Starting a device over: at the next start everything Justus saved on it goes, its key too, so
 * that it is a new one. It waits for that start because the albums are open until then, and so there
 * is a way back. For a computer that was removed, and a phone that was replaced or refused. Decisions
 * in docs/adr/0009-a-person-has-devices.md and docs/adr/0011-a-lost-phone.md.
 */
import { SHARED_IN_DIR } from "@justus/core";
import { isUnfinishedMove } from "../albums/unfinished-moves";
import type { Files, Paths } from "../ports/files";

/** Its presence asks for it. It goes last, so a start that was cut off is done again. */
const MARKER = "start-over";
/** What goes is moved into such a folder first: that is quick, and all of it is done or none is open. */
const LEFT = "started-over-";

/** What Justus writes in its folder. Nothing else there goes: the folder can be one the person chose. */
const FOLDERS = ["cache", "corestore", "deleted-photos", "profile-pictures", "video-adds"];
const JSON_FILES = [
  "blocked",
  "cleared",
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
  const [, file] = JSON_FILE.exec(name) ?? [];
  return file !== undefined && JSON_FILES.includes(file);
}

export interface StartOverOptions {
  storageDir: string;
  /** On a phone: it is next to `storageDir` there. */
  cacheDir?: string;
  files: Pick<
    Files,
    "existsSync" | "mkdirSync" | "readdirSync" | "renameSync" | "rmSync" | "writeFileSync"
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
      putAway(storageDir, { into: storageDir, isOurs: isSaved });
      if (cacheDir !== undefined) putCacheAway(cacheDir);
      files.rmSync(marker, { force: true });
    },
    clearLeft() {
      for (const dir of cacheDir === undefined ? [storageDir] : [storageDir, cacheDir]) {
        for (const name of namesIn(dir).filter((each) => each.startsWith(LEFT))) {
          files.rmSync(paths.join(dir, name), { recursive: true, force: true });
        }
      }
    },
  };
}

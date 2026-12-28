/**
 * Starting a computer over: at the next start everything Justus saved on it goes, its key too, so
 * that a phone can add it as a new one. It waits for that start because the albums are open until
 * then, and so there is a way back. Decision in docs/adr/0009-a-person-has-devices.md.
 */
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
  "presence",
  "said-yes",
  "seen",
];

/** Whether Justus saved this in its folder. The lock, the log and the socket of the running program are not saved for anybody. */
export function isSaved(name: string): boolean {
  // Also "justus.json.tmp" and "justus.json.damaged-1766900000000".
  const [file, ending] = name.split(".", 2);
  if (ending === undefined) return FOLDERS.includes(name);
  return ending === "json" && file !== undefined && JSON_FILES.includes(file);
}

export interface StartOverOptions {
  storageDir: string;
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
  const { storageDir, files, paths } = options;
  const marker = paths.join(storageDir, MARKER);

  function isAsked(): boolean {
    return files.existsSync(marker);
  }

  function names(): string[] {
    return files.readdirSync(storageDir).map(String);
  }

  /** A folder that is not there yet, also when an earlier start was cut off. */
  function newLeft(): string {
    const taken = names().filter((name) => name.startsWith(LEFT));
    let count = taken.length;
    while (taken.includes(`${LEFT}${count}`)) count += 1;
    return paths.join(storageDir, `${LEFT}${count}`);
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
      const left = newLeft();
      files.mkdirSync(left);
      for (const name of names().filter(isSaved)) {
        files.renameSync(paths.join(storageDir, name), paths.join(left, name));
      }
      files.rmSync(marker, { force: true });
    },
    clearLeft() {
      if (!files.existsSync(storageDir)) return;
      for (const name of names().filter((each) => each.startsWith(LEFT))) {
        files.rmSync(paths.join(storageDir, name), { recursive: true, force: true });
      }
    },
  };
}

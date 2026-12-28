/**
 * Starting a computer over: at the next start everything Justus saved on it goes, its key too, so
 * that a phone can add it as a new one. It waits for that start because the albums are open until
 * then. Decision in docs/adr/0009-a-person-has-devices.md.
 */
import type { Files, Paths } from "../ports/files";

/** Its presence asks for it. It goes last, so a start that was cut off is done again. */
const MARKER = "start-over";
/** What the window's own process holds open: the lock and the log it writes now. */
const NOT_OURS = new Set(["justus.lock", "backend.log"]);

export interface StartOverOptions {
  storageDir: string;
  files: Pick<Files, "existsSync" | "readdirSync" | "rmSync" | "writeFileSync">;
  paths: Pick<Paths, "join">;
}

export interface StartOver {
  isAsked(): boolean;
  /** Throws when the disk is full. */
  ask(): void;
  /** Deletes what was saved, when that was asked for. Call it before anything in the folder is open. */
  finish(): void;
}

export function createStartOver(options: StartOverOptions): StartOver {
  const { storageDir, files, paths } = options;
  const marker = paths.join(storageDir, MARKER);

  function isAsked(): boolean {
    return files.existsSync(marker);
  }

  return {
    isAsked,
    ask() {
      files.writeFileSync(marker, "");
    },
    finish() {
      if (!isAsked()) return;
      for (const name of files.readdirSync(storageDir)) {
        const file = String(name);
        if (file === MARKER || NOT_OURS.has(file)) continue;
        files.rmSync(paths.join(storageDir, file), { recursive: true, force: true });
      }
      files.rmSync(marker, { force: true });
    },
  };
}

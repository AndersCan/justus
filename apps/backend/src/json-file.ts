import type { Files } from "./ports/files";

/** The parsed JSON in `file`; undefined when it is missing, unreadable or not JSON (logged as `name`). */
export function readJsonFile(files: Files, file: string, name: string): unknown {
  let text: string;
  try {
    if (!files.existsSync(file)) return undefined;
    text = files.readFileSync(file, "utf8") as string;
  } catch (e) {
    console.error(`[justus] ${name} unreadable: ${String(e)}`);
    return undefined;
  }
  try {
    return JSON.parse(text);
  } catch (e) {
    console.error(`[justus] ${name} is not JSON: ${String(e)}`);
    return undefined;
  }
}

interface WriteTextOptions {
  dir: string;
  file: string;
  text: string;
}

/** Waits until the bytes of `target` are on the disk: a rename can outlive a power cut that the bytes do not. Throws on failure. */
export function syncFile(
  files: Pick<Files, "closeSync" | "fsyncSync" | "openSync">,
  target: string,
): void {
  const handle = files.openSync(target, "r");
  try {
    files.fsyncSync(handle);
  } finally {
    files.closeSync(handle);
  }
}

/** So that a power cut does not undo a rename in it. Not every system allows this for a folder: the old or the new file is there then. */
export function syncFolder(
  files: Pick<Files, "closeSync" | "fsyncSync" | "openSync">,
  dir: string,
): void {
  try {
    syncFile(files, dir);
  } catch {
    // Not allowed here.
  }
}

/** Writes `text` to a temp file, waits until the disk has it, and renames it over `file`, so a crash or a power cut keeps the old file. Throws on failure. */
export function writeTextFile(files: Files, options: WriteTextOptions): void {
  const { dir, file, text } = options;
  const tmp = `${file}.tmp`;
  files.mkdirSync(dir, { recursive: true });
  files.writeFileSync(tmp, text);
  syncFile(files, tmp);
  files.renameSync(tmp, file);
  syncFolder(files, dir);
}

/** Writes `body` as JSON, as `writeTextFile` does. */
export function writeJsonFile(files: Files, dir: string, file: string, body: unknown): void {
  writeTextFile(files, { dir, file, text: JSON.stringify(body) });
}

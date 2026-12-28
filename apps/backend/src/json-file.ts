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

/** Waits until the bytes of `file` are on the disk: a rename can outlive a power cut that the bytes do not. Throws on failure. */
export function syncFile(
  files: Pick<Files, "closeSync" | "fsyncSync" | "openSync">,
  file: string,
): void {
  const handle = files.openSync(file, "r+");
  try {
    files.fsyncSync(handle);
  } finally {
    files.closeSync(handle);
  }
}

interface WriteJsonOptions {
  /** Also a power cut right after keeps the new file whole. It takes a moment in which nothing else runs. */
  isSynced?: true | undefined;
}

/** Writes `body` to a temp file and renames it over `file`, so a crash keeps the old file. Throws on failure. */
export function writeJsonFile(
  files: Files,
  dir: string,
  file: string,
  body: unknown,
  options: WriteJsonOptions = {},
): void {
  const tmp = `${file}.tmp`;
  files.mkdirSync(dir, { recursive: true });
  files.writeFileSync(tmp, JSON.stringify(body));
  if (options.isSynced) syncFile(files, tmp);
  files.renameSync(tmp, file);
}

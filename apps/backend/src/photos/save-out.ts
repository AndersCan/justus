/** Moves the files of a share to the person's Downloads folder on a computer: all of them or none. */
import type { SavedOut } from "@justus/core";
import { syncFile, syncFolder } from "../json-file.ts";
import { errText } from "../p2p-log.ts";
import type { RangeStream } from "../ports/drive-store.ts";
import type { Files, Paths } from "../ports/files.ts";
import { refuseThrown } from "../video/video-refusal.ts";
import { isBatchName, type ShareRun } from "./share-batches.ts";

export interface SaveOutOptions {
  batch: string;
  /** `<cacheDir>/shared-out`. */
  dir: string;
  /** The person's Downloads folder. */
  to: string;
  run: ShareRun;
  /** Whether the disk of the Downloads folder has room for this many bytes. */
  hasRoom(bytes: number): boolean;
  /** The digest of what is in a file. */
  hashFile(path: string): Promise<string>;
  fs: Files;
  path: Pick<Paths, "join">;
}

export type SavedShare =
  | ({ kind: "saved" } & SavedOut)
  | { kind: "bad-request" }
  | { kind: "not-found" }
  | { kind: "no-room" }
  | { kind: "failed"; reason: string };

/** A file of the share, and what it is called in Downloads until all of them are there. */
interface FileToSave {
  name: string;
  source: string;
  part: string;
  size: number;
}

/** No part of a path is in such a name. */
function isSharedName(name: unknown): name is string {
  return typeof name === "string" && /^justus-[a-z0-9-]+\.[a-z0-9]+$/.test(name);
}

function isNamingFiles(names: unknown): names is string[] {
  if (!Array.isArray(names) || names.length === 0) return false;
  return names.every(isSharedName) && new Set(names).size === names.length;
}

export async function saveShare(names: unknown, options: SaveOutOptions): Promise<SavedShare> {
  const { batch, dir, to, hasRoom, fs, path } = options;
  if (!isBatchName(batch) || !isNamingFiles(names)) return { kind: "bad-request" };
  try {
    const sources = names.map((name) => path.join(dir, batch, name));
    if (!sources.every((source) => fs.existsSync(source))) return { kind: "not-found" };
    const files = names.map((name): FileToSave => {
      const source = path.join(dir, batch, name);
      const part = path.join(to, `${batch}-${name}.part`);
      return { name, source, part, size: fs.statSync(source).size };
    });
    fs.mkdirSync(to, { recursive: true });
    const bytes = files.reduce((sum, { size }) => sum + size, 0);
    if (!hasRoom(bytes)) return { kind: "no-room" };
    await copyAll(files, options);
    removeFiles(sources, { fs });
    return { kind: "saved", saved: files.length, folder: to };
  } catch (thrown: unknown) {
    if (refuseThrown(thrown).code === "no-space") return { kind: "no-room" };
    return { kind: "failed", reason: errText(thrown) };
  }
}

/** Copies, as Downloads can be on another disk. Nothing has its own name before all of it is written. */
async function copyAll(files: readonly FileToSave[], options: SaveOutOptions): Promise<void> {
  const { to, run, fs } = options;
  const written: FileToSave[] = [];
  const made: string[] = [];
  try {
    for (const file of files) {
      if (await isSavedAlready(file, options)) continue;
      written.push(file);
      const source = fs.createReadStream(file.source) as unknown as RangeStream;
      const count = await run.writeFile(source, file.part);
      if (count !== file.size) throw new Error(`copy: ${count} of ${file.size} bytes`);
      syncFile(fs, file.part);
    }
    if (run.isCancelled()) throw new Error("the share is cancelled");
    for (const { name, part } of written) {
      const target = freeTarget(name, options);
      fs.renameSync(part, target);
      made.push(target);
    }
    syncFolder(fs, to);
  } catch (thrown: unknown) {
    removeFiles([...written.map(({ part }) => part), ...made], { fs });
    throw thrown;
  }
}

interface TargetOptions extends Pick<SaveOutOptions, "to" | "path"> {
  count: number;
}

/** The names a file can get in Downloads: its own, then with a number. */
function targetOf(name: string, options: TargetOptions): string {
  const { to, path, count } = options;
  const dot = name.lastIndexOf(".");
  const [stem, extension] = [name.slice(0, dot), name.slice(dot)];
  const number = count === 1 ? "" : ` (${count})`;
  return path.join(to, `${stem}${number}${extension}`);
}

/** Never a file the person has: they can have changed it. */
function freeTarget(name: string, options: SaveOutOptions): string {
  for (let count = 1; ; count += 1) {
    const target = targetOf(name, { ...options, count });
    if (!options.fs.existsSync(target)) return target;
  }
}

/** Saved twice, a photo is there once. */
async function isSavedAlready(file: FileToSave, options: SaveOutOptions): Promise<boolean> {
  const { fs, hashFile } = options;
  for (let count = 1; ; count += 1) {
    const target = targetOf(file.name, { ...options, count });
    if (!fs.existsSync(target)) return false;
    if (fs.statSync(target).size !== file.size) continue;
    if ((await hashFile(target)) === (await hashFile(file.source))) return true;
  }
}

/** What cannot be removed is left, and the rest still goes. */
function removeFiles(files: readonly string[], options: Pick<SaveOutOptions, "fs">): void {
  for (const file of files) {
    try {
      options.fs.rmSync(file, { force: true });
    } catch {
      // Left in place.
    }
  }
}

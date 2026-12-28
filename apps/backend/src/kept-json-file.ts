import { writeJsonFile } from "./json-file";
import type { Files, Paths } from "./ports/files";

interface KeptJsonFileOptions<Value> {
  dir: string;
  name: string;
  files: Files;
  paths: Paths;
  /** What a missing or damaged file reads as. */
  empty: Value;
  /** The value in the parsed JSON; undefined when it has an unexpected shape. */
  fromJson: (parsed: unknown) => Value | undefined;
  toJson: (value: Value) => unknown;
  /** Set when something is deleted that only this file could replace: `save` then waits for the disk. */
  isSynced?: true;
}

export interface KeptJsonFile<Value> {
  load: () => Value;
  /** Replaces the file. Throws on failure, and then `load` still gives the old value. */
  save: (value: Value) => void;
}

/**
 * A JSON file read on first use, then served from memory. A file that could not be read is tried
 * again on the next use, since that may pass. What is still unreadable or damaged when a new file
 * is saved moves to `<name>.damaged-<time>`: nothing is lost, and saving works again.
 */
export function createKeptJsonFile<Value>(
  options: KeptJsonFileOptions<Value>,
): KeptJsonFile<Value> {
  const { dir, name, files, paths, empty, fromJson, toJson, isSynced } = options;
  const file = paths.join(dir, name);
  let cache: { value: Value } | undefined;
  let problem: string | undefined;

  /** Logged once, not on every use of a file that stays unreadable. */
  function setProblem(found: string): void {
    if (found !== problem) console.error(`[justus] ${name} ${found}`);
    problem = found;
  }

  function parse(text: string): Value {
    try {
      const value = fromJson(JSON.parse(text));
      if (value !== undefined) return value;
      setProblem("has an unexpected shape");
    } catch (error: unknown) {
      setProblem(`is not JSON: ${String(error)}`);
    }
    return empty;
  }

  function load(): Value {
    if (cache) return cache.value;
    let text: string | undefined;
    try {
      if (files.existsSync(file)) text = String(files.readFileSync(file, "utf8"));
    } catch (error: unknown) {
      setProblem(`unreadable: ${String(error)}`);
      return empty;
    }
    problem = undefined;
    cache = { value: text === undefined ? empty : parse(text) };
    return cache.value;
  }

  function write(target: string, value: Value): void {
    writeJsonFile(files, dir, target, toJson(value), { isSynced });
  }

  /** The new file is complete before the old one moves, so a full disk changes nothing. */
  function saveBesideDamaged(value: Value): void {
    const fresh = `${file}.fresh`;
    write(fresh, value);
    if (files.existsSync(file)) files.renameSync(file, `${file}.damaged-${Date.now()}`);
    files.renameSync(fresh, file);
  }

  return {
    load,
    save(value) {
      if (problem === undefined) write(file, value);
      else saveBesideDamaged(value);
      problem = undefined;
      cache = { value };
    },
  };
}

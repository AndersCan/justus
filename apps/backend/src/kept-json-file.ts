import { syncFolder, writeTextFile } from "./json-file";
import type { Files, Paths } from "./ports/files";

interface KeptJsonFileOptions<Value> {
  dir: string;
  name: string;
  files: Files;
  paths: Pick<Paths, "join">;
  /** What a missing file reads as, and a damaged one without a good copy. */
  empty: Value;
  /** The value in the parsed JSON; undefined when it has an unexpected shape. */
  fromJson: (parsed: unknown) => Value | undefined;
  toJson: (value: Value) => unknown;
}

export interface KeptJsonFile<Value> {
  load: () => Value;
  /** Replaces the file. Throws on failure, and then `load` still gives the old value. */
  save: (value: Value) => void;
}

/** `restored`: the last good copy was used, which can lack the newest change. `lost`: there was none. */
export type SavedDamage = "restored" | "lost";

export interface OpenedJsonFile<Value> extends KeptJsonFile<Value> {
  /** The last `load` could not read what is there, although it can be whole. */
  isUnreadable: () => boolean;
  /** Goes on with the last good copy when the file stays unreadable. False when there is no whole one. */
  acceptCopy: () => boolean;
  /** How the file was found damaged since the app started, for the person to know. */
  damage: () => SavedDamage | undefined;
  /** The same, and "lost" too for as long as the file cannot be read and has no whole copy: `load` gives nothing then. Reads the file. */
  damageToTell: () => SavedDamage | undefined;
}

type Found<Value> =
  | { kind: "missing" }
  | { kind: "unreadable" | "damaged"; why: string }
  | { kind: "whole"; value: Value; text: string };

function isMissing(thrown: unknown): boolean {
  return thrown instanceof Error && "code" in thrown && thrown.code === "ENOENT";
}

/**
 * A JSON file read on first use, then served from memory. Each save also writes `<name>.last`, the
 * last good copy, which is used when the file is damaged. Reading a whole file writes a missing
 * or older copy too: a Justus without copies saved the file, or the app ended before the copy. A file
 * that could not be read is tried again on the next use, since that may pass. What is still unreadable
 * or damaged when a new file is saved moves to `<name>.damaged-<time>`: nothing is lost, and saving
 * works again.
 * Starting over deletes all of these (start-over/start-over.ts).
 */
export function createKeptJsonFile<Value>(
  options: KeptJsonFileOptions<Value>,
): OpenedJsonFile<Value> {
  const { dir, name, files, paths, empty, fromJson, toJson } = options;
  const file = paths.join(dir, name);
  const copy = `${file}.last`;
  let cache: { value: Value } | undefined;
  let problem: string | undefined;
  let isUnreadable = false;
  let damage: SavedDamage | undefined;
  /** What `damage` becomes when a file that could not be read is replaced. */
  let damageOnSave: SavedDamage | undefined;

  /** Logged once, not on every use of a file that stays unreadable. */
  function setProblem(found: string): void {
    if (found !== problem) console.error(`[justus] ${name} ${found}`);
    problem = found;
  }

  function readFrom(source: string): Found<Value> {
    let text: string;
    try {
      text = String(files.readFileSync(source, "utf8"));
    } catch (error: unknown) {
      if (isMissing(error)) return { kind: "missing" };
      return { kind: "unreadable", why: `unreadable: ${String(error)}` };
    }
    try {
      const value = fromJson(JSON.parse(text));
      if (value !== undefined) return { kind: "whole", value, text };
      return { kind: "damaged", why: "has an unexpected shape" };
    } catch (error: unknown) {
      return { kind: "damaged", why: `is not JSON: ${String(error)}` };
    }
  }

  /** The file is not whole: the last good copy, or empty. */
  function loadCopy(found: Exclude<Found<Value>, { kind: "whole" }>): Value {
    const last = readFrom(copy);
    const isFirstStart = found.kind === "missing" && last.kind === "missing";
    if (isFirstStart) {
      problem = undefined;
      cache = { value: empty };
      return empty;
    }
    const isCopyWhole = last.kind === "whole";
    const why = found.kind === "missing" ? "is missing" : found.why;
    setProblem(isCopyWhole ? `${why}; using the last good copy` : why);
    const value = isCopyWhole ? last.value : empty;
    isUnreadable = found.kind === "unreadable" || last.kind === "unreadable";
    damageOnSave = isCopyWhole ? "restored" : "lost";
    if (isUnreadable) return value;
    damage = damageOnSave;
    cache = { value };
    return value;
  }

  function acceptCopy(): boolean {
    const last = readFrom(copy);
    if (last.kind !== "whole") return false;
    isUnreadable = false;
    damage = "restored";
    cache = { value: last.value };
    return true;
  }

  function isCopyOf(text: string): boolean {
    try {
      return String(files.readFileSync(copy, "utf8")) === text;
    } catch {
      return false;
    }
  }

  function load(): Value {
    if (cache) return cache.value;
    isUnreadable = false;
    const found = readFrom(file);
    if (found.kind !== "whole") return loadCopy(found);
    problem = undefined;
    cache = { value: found.value };
    if (!isCopyOf(found.text)) saveCopy(found.text);
    return found.value;
  }

  /**
   * The new file is complete before the old one moves, so a full disk changes nothing. The copy is the new
   * one by then too: an app that is ended between the two renames finds that.
   */
  function saveBesideDamaged(text: string): void {
    const fresh = `${file}.fresh`;
    writeTextFile(files, { dir, file: fresh, text });
    writeTextFile(files, { dir, file: copy, text });
    if (files.existsSync(file)) files.renameSync(file, `${file}.damaged-${Date.now()}`);
    files.renameSync(fresh, file);
    syncFolder(files, dir);
  }

  /**
   * After the file, so one of the two is whole at every moment, and a failure here fails nothing. The
   * disk has the file by then, so nothing waits until it has the copy too: a slow phone waits once per save.
   * An old copy goes when it cannot be replaced: it could bring back somebody who was blocked or removed since.
   */
  function saveCopy(text: string): void {
    try {
      files.writeFileSync(`${copy}.tmp`, text);
      files.renameSync(`${copy}.tmp`, copy);
    } catch (error: unknown) {
      console.error(`[justus] the copy of ${name} was not saved: ${String(error)}`);
      deleteCopy();
    }
  }

  function deleteCopy(): void {
    try {
      files.rmSync(copy, { force: true });
    } catch (error: unknown) {
      console.error(`[justus] the old copy of ${name} was not deleted: ${String(error)}`);
    }
  }

  function damageToTell(): SavedDamage | undefined {
    load();
    return damage ?? (isUnreadable && damageOnSave === "lost" ? "lost" : undefined);
  }

  return {
    load,
    save(value) {
      const text = JSON.stringify(toJson(value));
      if (problem === undefined) {
        writeTextFile(files, { dir, file, text });
        saveCopy(text);
      } else {
        saveBesideDamaged(text);
        damage = damageOnSave;
      }
      problem = undefined;
      isUnreadable = false;
      cache = { value };
    },
    isUnreadable: () => isUnreadable,
    acceptCopy,
    damage: () => damage,
    damageToTell,
  };
}

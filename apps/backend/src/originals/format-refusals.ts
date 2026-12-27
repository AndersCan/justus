import { readJsonFile, writeJsonFile } from "../json-file.ts";
import { isTextJSON } from "../membership/records.ts";
import type { Files } from "../ports/files.ts";
import { errText } from "../p2p-log.ts";

export interface FormatRefusalsDeps {
  fs: Files;
  /** The list is `name` in the folder `dir`. */
  dir: string;
  name: string;
  /** Of the app. Another version starts with an empty list, as it may convert what this one could not. */
  version: string;
}

/** (maker, photo) pairs that are not asked again. */
export interface FormatRefusals {
  has(pair: string): boolean;
  add(pair: string): void;
}

/** Keeps the refusals on disk until the app is updated. */
export function createFormatRefusals(deps: FormatRefusalsDeps): FormatRefusals {
  const { fs, dir, name, version } = deps;
  const file = `${dir}/${name}`;
  const pairs = new Set(readPairs(readJsonFile(fs, file, name), { version }));
  return {
    has: (pair) => pairs.has(pair),
    add(pair) {
      if (pairs.has(pair)) return;
      pairs.add(pair);
      try {
        writeJsonFile(fs, dir, file, { version, pairs: [...pairs] });
      } catch (error: unknown) {
        console.error(`[justus] ${name} not saved: ${errText(error)}`);
      }
    },
  };
}

function readPairs(saved: unknown, options: Pick<FormatRefusalsDeps, "version">): string[] {
  if (!isTextJSON(saved) || saved.version !== options.version) return [];
  if (!Array.isArray(saved.pairs)) return [];
  return saved.pairs.filter((pair) => typeof pair === "string");
}

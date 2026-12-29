import { CoreError, err, ok } from "@ekrooh/bare/core";
import { emptySeen, SEEN_VERSION, type SeenRecord } from "@justus/core";
import { createKeptJsonFile } from "./kept-json-file";
import type { Files, Paths } from "./ports/files";

type SeenStoreOpts = { dir: string; files: Files; paths: Paths };

export const SEEN_NEWER_VERSION = "justus.seen/unsupported-version";

export type SeenStore = {
  read(): [null, SeenRecord] | [CoreError, null];
  write(record: SeenRecord): Promise<[null, Record<string, never>] | [CoreError, null]>;
};

interface SavedSeen {
  record: SeenRecord;
  /** The version of a file that a newer app wrote. */
  newer?: number;
}

/** Undefined for an unexpected shape. */
function seenFromJson(parsed: unknown): SavedSeen | undefined {
  if (typeof parsed !== "object" || parsed === null || !("version" in parsed)) return undefined;
  if (typeof parsed.version !== "number") return undefined;
  if (parsed.version !== SEEN_VERSION) return { record: emptySeen(), newer: parsed.version };
  const known = "known" in parsed ? parsed.known : undefined;
  const isKeyed = typeof known === "object" && known !== null && !Array.isArray(known);
  return isKeyed ? { record: parsed as SeenRecord } : undefined;
}

/** The seen file in `dir`: the `SeenRecord` itself. Read once on first use,
 * then served from memory. Writes go to a temp file and are renamed over the
 * real one. A damaged file is kept beside the new one, and one from a newer app
 * is never overwritten. */
export function createSeenStore(opts: SeenStoreOpts): SeenStore {
  const { load, save } = createKeptJsonFile<SavedSeen>({
    ...opts,
    name: "seen.json",
    empty: { record: emptySeen() },
    fromJson: seenFromJson,
    toJson: ({ record }) => record,
  });

  function newerError(version: number) {
    return err(
      SEEN_NEWER_VERSION,
      `seen.json version ${version} is newer than this app: update Justus`,
    );
  }

  return {
    read() {
      const loaded = load();
      if (loaded.newer !== undefined) return newerError(loaded.newer);
      return ok(loaded.record);
    },
    async write(record) {
      const loaded = load();
      if (loaded.newer !== undefined) return newerError(loaded.newer);
      save({ record });
      return ok({});
    },
  };
}

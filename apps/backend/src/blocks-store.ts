import { CoreError, err, ok } from "@ekrooh/bare/core";
import { BLOCK_NAME_MAX, BlockError, type Blocked } from "@justus/core";
import { readJsonFile, writeJsonFile } from "./json-file";
import { isHexKey } from "./membership/records";
import type { Files, Paths } from "./ports/files";
import { cutName } from "./cut-name";

type BlocksStoreOpts = { dir: string; files: Files; paths: Paths };

export type BlocksStore = {
  list(): [null, Blocked[]] | [CoreError, null];
  /** Sync read, for the photo path: is this identity blocked on this phone. */
  has(identity: string): boolean;
  add(identity: string, name: string): Promise<[null, Blocked] | [CoreError, null]>;
  remove(identity: string): Promise<[null, { removed: boolean }] | [CoreError, null]>;
};

function readBlocks(files: Files, file: string): Map<string, Blocked> {
  const blocked = new Map<string, Blocked>();
  const parsed = readJsonFile(files, file, "blocked.json");
  if (parsed === undefined) return blocked;
  const entries =
    typeof parsed === "object" && parsed !== null && "blocked" in parsed ? parsed.blocked : null;
  if (typeof entries !== "object" || entries === null || Array.isArray(entries)) {
    console.error("[justus] blocked.json has an unexpected shape");
    return blocked;
  }
  for (const [identity, entry] of Object.entries(entries)) {
    if (!isHexKey(identity)) continue;
    if (typeof entry !== "object" || entry === null) continue;
    if (!("name" in entry) || typeof entry.name !== "string" || entry.name.trim() === "") continue;
    if (!("at" in entry) || typeof entry.at !== "number") continue;
    blocked.set(identity.toLowerCase(), {
      identity: identity.toLowerCase(),
      name: entry.name,
      at: entry.at,
    });
  }
  return blocked;
}

/** The blocks file in `dir`: `{ version: 1, blocked: { <identity>: { name, at } } }`.
 * Read once on first use, then served from memory. Writes go to a temp file and
 * are renamed over the real one, so a crash keeps the old file. */
export function createBlocksStore(opts: BlocksStoreOpts): BlocksStore {
  const { files, paths } = opts;
  const file = paths.join(opts.dir, "blocked.json");
  let cache: Map<string, Blocked> | null = null;

  function load(): Map<string, Blocked> {
    cache ??= readBlocks(files, file);
    return cache;
  }

  function write(blocked: Map<string, Blocked>): void {
    const body = {
      version: 1,
      blocked: Object.fromEntries(
        [...blocked].map(([identity, b]) => [identity, { name: b.name, at: b.at }]),
      ),
    };
    writeJsonFile(files, opts.dir, file, body);
  }

  return {
    list() {
      return ok([...load().values()]);
    },
    has(identity) {
      if (!isHexKey(identity)) return false;
      return load().has(identity.toLowerCase());
    },
    async add(identity, name) {
      if (!isHexKey(identity)) {
        return err(BlockError.INVALID_KEY, "identity must be 64 hex characters");
      }
      const key = identity.toLowerCase();
      const blocked = load();
      const existing = blocked.get(key);
      if (existing !== undefined) return ok(existing);
      const trimmed = cutName(name.trim(), { max: BLOCK_NAME_MAX });
      if (trimmed === "") return err(BlockError.NAME_REQUIRED, "name is required");
      const entry: Blocked = { identity: key, name: trimmed, at: Date.now() };
      const next = new Map(blocked).set(key, entry);
      try {
        write(next);
      } catch (e) {
        return err(BlockError.WRITE_FAILED, `could not save blocks: ${String(e)}`);
      }
      cache = next;
      return ok(entry);
    },
    async remove(identity) {
      if (!isHexKey(identity)) {
        return err(BlockError.INVALID_KEY, "identity must be 64 hex characters");
      }
      const key = identity.toLowerCase();
      const blocked = load();
      if (!blocked.has(key)) return ok({ removed: false });
      const next = new Map(blocked);
      next.delete(key);
      try {
        write(next);
      } catch (e) {
        return err(BlockError.WRITE_FAILED, `could not save blocks: ${String(e)}`);
      }
      cache = next;
      return ok({ removed: true });
    },
  };
}

import { CoreError, err, ok } from "@ekrooh/bare/core";
import { BLOCK_NAME_MAX, BlockError, type Blocked } from "@justus/core";
import { createKeptJsonFile, type SavedDamage } from "./kept-json-file";
import { isHexKey } from "./membership/records";
import type { Files, Paths } from "./ports/files";
import { cutName } from "./cut-name";

type BlocksStoreOpts = { dir: string; files: Files; paths: Paths };

export type BlocksStore = {
  list(): [null, Blocked[]] | [CoreError, null];
  /** Sync read, for the photo path: is this identity blocked on this phone. */
  has(identity: string): boolean;
  add(identity: string, name: string): Promise<[null, Blocked] | [CoreError, null]>;
  /** Takes all of them off in one save. */
  remove(identities: readonly string[]): Promise<[null, { removed: boolean }] | [CoreError, null]>;
  /** How the file was found damaged since the app started. Reads it when nothing has yet. */
  damage(): SavedDamage | undefined;
};

/** The people in the parsed file; undefined when it has an unexpected shape. */
function blocksFromJson(parsed: unknown): Map<string, Blocked> | undefined {
  const blocked = new Map<string, Blocked>();
  const entries =
    typeof parsed === "object" && parsed !== null && "blocked" in parsed ? parsed.blocked : null;
  const isKeyed = typeof entries === "object" && entries !== null && !Array.isArray(entries);
  if (!isKeyed) return undefined;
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

function blocksToJson(blocked: Map<string, Blocked>) {
  const entries = [...blocked].map(([identity, b]) => [identity, { name: b.name, at: b.at }]);
  return { version: 1, blocked: Object.fromEntries(entries) };
}

/** The blocks file in `dir`: `{ version: 1, blocked: { <identity>: { name, at } } }`.
 * Writes go to a temp file and are renamed over the real one, so a crash keeps
 * the old file. A damaged file is kept beside the new one. */
export function createBlocksStore(opts: BlocksStoreOpts): BlocksStore {
  const { load, save, damage, isUnreadable } = createKeptJsonFile<Map<string, Blocked>>({
    ...opts,
    name: "blocked.json",
    empty: new Map(),
    fromJson: blocksFromJson,
    toJson: blocksToJson,
  });

  return {
    damage() {
      const blocked = load();
      // Until it can be read nobody counts as blocked, and the person has to know.
      const isNobodyKnown = isUnreadable() && blocked.size === 0;
      return damage() ?? (isNobodyKnown ? "lost" : undefined);
    },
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
        save(next);
      } catch (e) {
        return err(BlockError.WRITE_FAILED, `could not save blocks: ${String(e)}`);
      }
      return ok(entry);
    },
    async remove(identities) {
      if (!identities.every(isHexKey)) {
        return err(BlockError.INVALID_KEY, "identity must be 64 hex characters");
      }
      const blocked = load();
      const next = new Map(blocked);
      for (const identity of identities) next.delete(identity.toLowerCase());
      if (next.size === blocked.size) return ok({ removed: false });
      try {
        save(next);
      } catch (e) {
        return err(BlockError.WRITE_FAILED, `could not save blocks: ${String(e)}`);
      }
      return ok({ removed: true });
    },
  };
}

import { CoreError, err, ok } from "@ekrooh/bare/core";
import { FRIEND_NAME_MAX, FriendError, type Friend } from "@justus/core";
import { cutName } from "./cut-name";
import { createKeptJsonFile, type SavedDamage } from "./kept-json-file";
import { isHexKey } from "./membership/records";
import type { Files, Paths } from "./ports/files";

type FriendsStoreOpts = { dir: string; files: Files; paths: Paths };

export type FriendsStore = {
  /** How the file was found damaged since the app started. Reads it when nothing has yet. */
  damage(): SavedDamage | undefined;
  list(): [null, Friend[]] | [CoreError, null];
  add(identity: string, name: string): Promise<[null, Friend] | [CoreError, null]>;
  rename(identity: string, name: string): Promise<[null, Friend] | [CoreError, null]>;
  remove(identity: string): Promise<[null, { removed: boolean }] | [CoreError, null]>;
};

/** The names in the parsed file; undefined when it has an unexpected shape. */
function friendsFromJson(parsed: unknown): Map<string, string> | undefined {
  const entries =
    typeof parsed === "object" && parsed !== null && "friends" in parsed ? parsed.friends : null;
  const isKeyed = typeof entries === "object" && entries !== null && !Array.isArray(entries);
  if (!isKeyed) return undefined;
  const friends = new Map<string, string>();
  for (const [identity, entry] of Object.entries(entries)) {
    if (!isHexKey(identity)) continue;
    if (typeof entry !== "object" || entry === null || !("name" in entry)) continue;
    if (typeof entry.name !== "string" || entry.name.trim() === "") continue;
    friends.set(identity.toLowerCase(), entry.name);
  }
  return friends;
}

function friendsToJson(friends: Map<string, string>) {
  const entries = [...friends].map(([identity, name]) => [identity, { name }]);
  return { version: 1, friends: Object.fromEntries(entries) };
}

/** The friends file in `dir`: `{ version: 1, friends: { <identity>: { name } } }`.
 * Read once on first use, then served from memory. Writes go to a temp file and
 * are renamed over the real one, so a crash keeps the old file. A damaged file is
 * kept beside the new one. */
export function createFriendsStore(opts: FriendsStoreOpts): FriendsStore {
  const { load, save, damageToTell } = createKeptJsonFile<Map<string, string>>({
    ...opts,
    name: "friends.json",
    empty: new Map(),
    fromJson: friendsFromJson,
    toJson: friendsToJson,
  });

  return {
    damage: damageToTell,
    list() {
      return ok([...load()].map(([identity, name]) => ({ identity, name })));
    },
    async add(identity, name) {
      if (!isHexKey(identity)) {
        return err(FriendError.INVALID_KEY, "identity must be 64 hex characters");
      }
      const key = identity.toLowerCase();
      const friends = load();
      const existing = friends.get(key);
      if (existing !== undefined) return ok({ identity: key, name: existing });
      const trimmed = cutName(name.trim(), { max: FRIEND_NAME_MAX });
      if (trimmed === "") return err(FriendError.NAME_REQUIRED, "name is required");
      const next = new Map(friends).set(key, trimmed);
      try {
        save(next);
      } catch (e) {
        return err(FriendError.WRITE_FAILED, `could not save friends: ${String(e)}`);
      }
      return ok({ identity: key, name: trimmed });
    },
    async rename(identity, name) {
      if (!isHexKey(identity)) {
        return err(FriendError.INVALID_KEY, "identity must be 64 hex characters");
      }
      const key = identity.toLowerCase();
      const trimmed = cutName(name.trim(), { max: FRIEND_NAME_MAX }).trim();
      if (trimmed === "") return err(FriendError.NAME_REQUIRED, "name is required");
      const friends = load();
      if (!friends.has(key)) return err(FriendError.NOT_FOUND, "that person is not saved");
      const next = new Map(friends).set(key, trimmed);
      try {
        save(next);
      } catch (e) {
        return err(FriendError.WRITE_FAILED, `could not save friends: ${String(e)}`);
      }
      return ok({ identity: key, name: trimmed });
    },
    async remove(identity) {
      if (!isHexKey(identity)) {
        return err(FriendError.INVALID_KEY, "identity must be 64 hex characters");
      }
      const key = identity.toLowerCase();
      const friends = load();
      if (!friends.has(key)) return ok({ removed: false });
      const next = new Map(friends);
      next.delete(key);
      try {
        save(next);
      } catch (e) {
        return err(FriendError.WRITE_FAILED, `could not save friends: ${String(e)}`);
      }
      return ok({ removed: true });
    },
  };
}

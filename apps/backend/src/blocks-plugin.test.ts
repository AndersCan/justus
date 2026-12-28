import { describe, expect, test } from "vite-plus/test";
import { CoreError } from "@ekrooh/bare/core";
import { BlockError, type Blocked } from "@justus/core";
import { createBlocksPlugin } from "./blocks-plugin";
import type { BlocksStore } from "./blocks-store";

const A = "a".repeat(64);
const B = "b".repeat(64);

function invoke(
  plugin: ReturnType<typeof createBlocksPlugin>,
  event: string,
  args: Record<string, unknown>,
) {
  const adapter = plugin.runtimes.bare;
  if (!adapter?.invoke) throw new Error("no invoke adapter");
  return adapter.invoke(event, args, { runtime: "bare", payload: new Uint8Array() });
}

function memoryStore(): BlocksStore {
  const stored: Blocked[] = [];
  return {
    damage: () => undefined,
    list: () => [null, stored],
    has: (identity) => stored.some((b) => b.identity === identity),
    add: async (identity, name) => {
      const entry = { identity, name, at: 1 };
      stored.push(entry);
      return [null, entry];
    },
    remove: async (identity) => {
      const at = stored.findIndex((b) => b.identity === identity);
      if (at >= 0) stored.splice(at, 1);
      return [null, { removed: at >= 0 }];
    },
  };
}

describe("justus.blocks plugin", () => {
  test("add, list and remove round-trip through the store", async () => {
    const plugin = createBlocksPlugin({ store: memoryStore(), ownIdentity: () => B });
    expect(await invoke(plugin, "blocks.add", { identity: A, name: "Sam" })).toEqual([
      null,
      { blocked: { identity: A, name: "Sam", at: 1 } },
    ]);
    expect(await invoke(plugin, "blocks.list", {})).toEqual([
      null,
      { blocked: [{ identity: A, name: "Sam", at: 1 }] },
    ]);
    expect(await invoke(plugin, "blocks.remove", { identity: A })).toEqual([
      null,
      { removed: true },
    ]);
    expect(await invoke(plugin, "blocks.list", {})).toEqual([null, { blocked: [] }]);
  });

  test("the block still stands while what it held back is ended", async () => {
    const store = memoryStore();
    const seen: boolean[] = [];
    const onUnblock = async ({ identity }: { identity: string }) => {
      await Promise.resolve();
      seen.push(store.has(identity));
    };
    const plugin = createBlocksPlugin({ store, ownIdentity: () => B, onUnblock });
    await invoke(plugin, "blocks.add", { identity: A, name: "Sam" });
    await invoke(plugin, "blocks.remove", { identity: A });
    expect(seen).toEqual([true]);
    expect(store.has(A)).toBe(false);
  });

  test("blocking your own identity is refused", async () => {
    const plugin = createBlocksPlugin({ store: memoryStore(), ownIdentity: () => A.toUpperCase() });
    const [e, result] = await invoke(plugin, "blocks.add", { identity: A, name: "Me" });
    expect(e).toBeInstanceOf(CoreError);
    expect(e?.code).toBe(BlockError.SELF);
    expect(result).toBeNull();
  });

  test("a bad identity is INVALID_KEY before the store is asked", async () => {
    const plugin = createBlocksPlugin({ store: memoryStore(), ownIdentity: () => undefined });
    const [e] = await invoke(plugin, "blocks.add", { identity: "nope", name: "X" });
    expect(e?.code).toBe(BlockError.INVALID_KEY);
  });

  test("store errors pass through", async () => {
    const store: BlocksStore = {
      ...memoryStore(),
      add: async () => [new CoreError(BlockError.WRITE_FAILED, "disk full"), null],
    };
    const plugin = createBlocksPlugin({ store, ownIdentity: () => B });
    const [e] = await invoke(plugin, "blocks.add", { identity: A, name: "Sam" });
    expect(e?.code).toBe(BlockError.WRITE_FAILED);
  });
});

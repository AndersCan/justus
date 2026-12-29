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
    remove: async (identities) => {
      const kept = stored.filter((b) => !identities.includes(b.identity));
      const removed = kept.length < stored.length;
      stored.splice(0, stored.length, ...kept);
      return [null, { removed }];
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

  test("a block names the person's other phones, and taking it back ends the entry of each", async () => {
    const [C, D] = ["c".repeat(64), "d".repeat(64)];
    const store = memoryStore();
    await store.add(A, "Sam");
    const phones = [A, C];
    const plugin = createBlocksPlugin({
      store,
      ownIdentity: () => B,
      otherPhonesOf: (identity) => {
        return phones.includes(identity) ? phones.filter((phone) => phone !== identity) : [];
      },
    });
    expect(await invoke(plugin, "blocks.add", { identity: C, name: "Sam" })).toEqual([
      null,
      { blocked: { identity: C, name: "Sam", at: 1, otherPhones: [A] } },
    ]);
    await invoke(plugin, "blocks.add", { identity: D, name: "Dora" });
    const dora = { identity: D, name: "Dora", at: 1 };
    expect((await invoke(plugin, "blocks.list", {}))[1]).toEqual({
      blocked: [
        { identity: A, name: "Sam", at: 1, otherPhones: [C] },
        { identity: C, name: "Sam", at: 1, otherPhones: [A] },
        dora,
      ],
    });
    await invoke(plugin, "blocks.remove", { identity: A });
    expect(await invoke(plugin, "blocks.list", {})).toEqual([null, { blocked: [dora] }]);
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

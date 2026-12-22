import { describe, expect, it } from "vite-plus/test";
import { ROOT_FOLDER, sessionLockName } from "./session-folder";
import { removeVideoLeftovers } from "./video-leftovers";

function fakeRoot(sessions: string[], hasFolder = true, stuck?: string) {
  const names = new Set(sessions);
  const removed: string[] = [];
  const folder = {
    async *keys() {
      for (const name of [...names]) yield name;
    },
    async removeEntry(name: string) {
      if (name === stuck) throw new DOMException(name, "NoModificationAllowedError");
      removed.push(name);
      names.delete(name);
    },
  };
  const root = {
    async getDirectoryHandle(name: string) {
      if (!hasFolder || name !== ROOT_FOLDER) throw new DOMException(name, "NotFoundError");
      return folder;
    },
  };
  return { root: root as unknown as FileSystemDirectoryHandle, removed };
}

function fakeLocks(held: string[]) {
  const requested: Array<{ name: string; ifAvailable: boolean | undefined }> = [];
  const locks = {
    async request(
      name: string,
      options: { ifAvailable?: boolean },
      callback: (lock: { name: string } | null) => Promise<void>,
    ) {
      requested.push({ name, ifAvailable: options.ifAvailable });
      await callback(held.includes(name) ? null : { name });
    },
  };
  return { locks: locks as unknown as Pick<LockManager, "request">, requested };
}

describe("removeVideoLeftovers", () => {
  it("removes sessions whose lock is free and keeps the ones still held", async () => {
    const root = fakeRoot(["a", "b", "c"]);
    const lock = fakeLocks([sessionLockName("b")]);
    await removeVideoLeftovers({ getRoot: async () => root.root, locks: lock.locks });
    expect(root.removed).toEqual(["a", "c"]);
    expect(lock.requested).toEqual(
      ["a", "b", "c"].map((session) => ({
        name: sessionLockName(session),
        ifAvailable: true,
      })),
    );
  });

  it("removes the others when one cannot go", async () => {
    const root = fakeRoot(["a", "b"], true, "a");
    await removeVideoLeftovers({ getRoot: async () => root.root, locks: fakeLocks([]).locks });
    expect(root.removed).toEqual(["b"]);
  });

  it("does nothing when storage is closed", async () => {
    const getRoot = () => Promise.reject(new DOMException("private", "SecurityError"));
    const { locks } = fakeLocks([]);
    await expect(removeVideoLeftovers({ getRoot, locks })).resolves.toBeUndefined();
  });

  it("does nothing when there is no video folder", async () => {
    const root = fakeRoot([], false);
    const lock = fakeLocks([]);
    await removeVideoLeftovers({ getRoot: async () => root.root, locks: lock.locks });
    expect(root.removed).toEqual([]);
    expect(lock.requested).toEqual([]);
  });
});

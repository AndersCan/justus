import { describe, expect, it } from "vite-plus/test";
import { EncoderError } from "../encoder-error";
import { createOutputStore } from "./output-store";
import { ROOT_FOLDER } from "./session-folder";

interface Policy {
  flushFails?: boolean;
  maxWrite: number;
  quota: boolean;
}

class FakeFile {
  isOpen = false;
  data = new Uint8Array(0);
  readonly name: string;
  readonly policy: Policy;

  constructor(name: string, policy: Policy) {
    this.name = name;
    this.policy = policy;
  }

  async getFile(): Promise<File> {
    return new File([this.data], this.name);
  }

  async createSyncAccessHandle() {
    const file = this;
    file.isOpen = true;
    return {
      write(data: Uint8Array, { at }: { at: number }): number {
        if (file.policy.quota) throw new DOMException("full", "QuotaExceededError");
        const count = Math.min(data.byteLength, file.policy.maxWrite);
        const next = new Uint8Array(Math.max(file.data.byteLength, at + count));
        next.set(file.data);
        next.set(data.subarray(0, count), at);
        file.data = next;
        return count;
      },
      truncate(size: number) {
        file.data = file.data.slice(0, size);
      },
      flush() {
        if (file.policy.flushFails) throw new DOMException("full", "QuotaExceededError");
      },
      close() {
        file.isOpen = false;
      },
    };
  }
}

class FakeDirectory {
  readonly dirs = new Map<string, FakeDirectory>();
  readonly files = new Map<string, FakeFile>();
  readonly policy: Policy;

  constructor(policy: Policy) {
    this.policy = policy;
  }

  async getDirectoryHandle(name: string, { create }: { create: boolean }): Promise<FakeDirectory> {
    let dir = this.dirs.get(name);
    if (!dir) {
      if (!create) throw new DOMException(name, "NotFoundError");
      dir = new FakeDirectory(this.policy);
      this.dirs.set(name, dir);
    }
    return dir;
  }

  async getFileHandle(name: string, { create }: { create: boolean }): Promise<FakeFile> {
    let file = this.files.get(name);
    if (!file) {
      if (!create) throw new DOMException(name, "NotFoundError");
      file = new FakeFile(name, this.policy);
      this.files.set(name, file);
    }
    return file;
  }

  async removeEntry(name: string): Promise<void> {
    if (!this.dirs.delete(name) && !this.files.delete(name)) {
      throw new DOMException(name, "NotFoundError");
    }
  }

  async *keys(): AsyncGenerator<string> {
    yield* [...this.dirs.keys(), ...this.files.keys()];
  }
}

function setup(
  policy: Policy = { maxWrite: Infinity, quota: false },
  estimate: () => Promise<{ quota?: number; usage?: number }> = async () => ({}),
) {
  const root = new FakeDirectory(policy);
  const store = createOutputStore({
    getRoot: async () => root as unknown as FileSystemDirectoryHandle,
    sessionId: "s1",
    estimate,
  });
  return { root, store };
}

async function text(file: Promise<File>): Promise<string> {
  return (await file).text();
}

describe("createOutputStore", () => {
  it("closes the file when the last flush fails", async () => {
    const { root, store } = setup({ maxWrite: Infinity, quota: false, flushFails: true });
    const writer = await store.openWriter(store.pathOf("id1", "video.mp4"));
    expect(() => writer.close()).toThrow();
    const folder = root.dirs.get(ROOT_FOLDER)?.dirs.get("s1")?.dirs.get("id1");
    expect(folder?.files.get("video.mp4")?.isOpen).toBe(false);
  });

  it("removes nothing, without an error, when storage is closed", async () => {
    const store = createOutputStore({
      getRoot: () => Promise.reject(new DOMException("private", "SecurityError")),
      sessionId: "s1",
      estimate: async () => ({}),
    });
    await expect(store.remove("id1")).resolves.toBeUndefined();
  });

  it("builds paths under the root, session and id", () => {
    const { store } = setup();
    expect(store.pathOf("id1", "video.mp4")).toBe(`${ROOT_FOLDER}/s1/id1/video.mp4`);
  });

  it("round-trips a blob", async () => {
    const { store } = setup();
    const path = store.pathOf("id1", "poster.jpg");
    await store.writeBlob(path, new Blob(["hello"]));
    expect(await text(store.readFile(path))).toBe("hello");
  });

  it("continues short writes until every byte is stored", async () => {
    const { store } = setup({ maxWrite: 3, quota: false });
    const path = store.pathOf("id1", "video.mp4");
    await store.writeBlob(path, new Blob(["0123456789"]));
    expect(await text(store.readFile(path))).toBe("0123456789");
  });

  it("turns a quota error on write into no-space", async () => {
    const { store } = setup({ maxWrite: Infinity, quota: true });
    const write = store.writeBlob(store.pathOf("id1", "video.mp4"), new Blob(["x"]));
    await expect(write).rejects.toBeInstanceOf(EncoderError);
    await expect(write).rejects.toMatchObject({ code: "no-space" });
  });

  it("treats a write that stores nothing as no-space", async () => {
    const { store } = setup({ maxWrite: 0, quota: false });
    const write = store.writeBlob(store.pathOf("id1", "video.mp4"), new Blob(["x"]));
    await expect(write).rejects.toMatchObject({ code: "no-space" });
  });

  it("opening a writer truncates what was there", async () => {
    const { store } = setup();
    const path = store.pathOf("id1", "video.mp4");
    await store.writeBlob(path, new Blob(["abcdef"]));
    await store.writeBlob(path, new Blob(["xy"]));
    expect(await text(store.readFile(path))).toBe("xy");
  });

  it("removes one id and leaves the others; removing a missing id is fine", async () => {
    const { store } = setup();
    const first = store.pathOf("id1", "video.mp4");
    const second = store.pathOf("id2", "video.mp4");
    await store.writeBlob(first, new Blob(["1"]));
    await store.writeBlob(second, new Blob(["2"]));
    await store.remove("id1");
    await expect(store.readFile(first)).rejects.toMatchObject({ name: "NotFoundError" });
    expect(await text(store.readFile(second))).toBe("2");
    await expect(store.remove("never")).resolves.toBeUndefined();
  });

  it("reports free bytes from the estimate, or undefined when unknown", async () => {
    const quota = setup(undefined, async () => ({ quota: 100, usage: 30 }));
    await expect(quota.store.freeBytes()).resolves.toBe(70);
    const over = setup(undefined, async () => ({ quota: 10, usage: 30 }));
    await expect(over.store.freeBytes()).resolves.toBe(0);
    const unknown = setup(undefined, async () => ({ quota: 10 }));
    await expect(unknown.store.freeBytes()).resolves.toBeUndefined();
    const broken = setup(undefined, () => Promise.reject(new Error("no estimate")));
    await expect(broken.store.freeBytes()).resolves.toBeUndefined();
  });
});

import path from "node:path";
import { beforeEach, describe, expect, test } from "vite-plus/test";
import { BlockError } from "@justus/core";
import { createFakeFiles, type FakeFiles } from "../test/fakes/fake-files";
import { failingReads } from "../test/fakes/failing-reads";
import type { Paths } from "./ports/files";
import { createBlocksStore } from "./blocks-store";

const A = "a".repeat(64);
const B = "b".repeat(64);

const paths: Paths = path;

let files: FakeFiles;
let dir = "";
beforeEach(() => {
  files = createFakeFiles();
  dir = files.mkdtempSync(path.join("/", "blocks-"));
});

function open() {
  return createBlocksStore({ dir, files, paths });
}

function blockedFile() {
  return path.join(dir, "blocked.json");
}

/** What the damaged files kept beside the real one hold. */
function keptAside() {
  const names = files.readdirSync(dir).map(String);
  const kept = names.filter((name) => name.startsWith("blocked.json.damaged-"));
  return kept.map((name) => files.readFileSync(path.join(dir, name), "utf8"));
}

describe("blocks store", () => {
  test("add then list and has", async () => {
    const store = open();
    expect(store.list()).toEqual([null, []]);
    expect(store.has(A)).toBe(false);
    const [e, entry] = await store.add(A, "Sam");
    expect(e).toBeNull();
    expect(entry).toEqual({ identity: A, name: "Sam", at: expect.any(Number) });
    expect(store.list()).toEqual([null, [entry]]);
    expect(store.has(A)).toBe(true);
    expect(store.has(A.toUpperCase())).toBe(true);
    expect(store.has(B)).toBe(false);
  });

  test("adding an existing identity keeps the first entry", async () => {
    const store = open();
    const [, first] = await store.add(A, "Sam");
    expect(await store.add(A, "Other")).toEqual([null, first]);
  });

  test("remove unblocks and survives a restart", async () => {
    const store = open();
    await store.add(A, "Sam");
    expect(await store.remove([A])).toEqual([null, { removed: true }]);
    expect(store.has(A)).toBe(false);
    expect(await store.remove([A])).toEqual([null, { removed: false }]);
    expect(open().list()).toEqual([null, []]);
  });

  test("blocks survive a restart", async () => {
    const [, entry] = await open().add(A, "Sam");
    expect(open().list()).toEqual([null, [entry]]);
    expect(open().has(A)).toBe(true);
  });

  test("name is trimmed, cut to 40, and required", async () => {
    const store = open();
    const [, entry] = await store.add(A, "  " + "x".repeat(60));
    expect(entry?.name).toBe("x".repeat(40));
    expect((await store.add(B, "   "))[0]?.code).toBe(BlockError.NAME_REQUIRED);
  });

  test("a name is never cut in the middle of an emoji", async () => {
    const fits = "x".repeat(39);
    const [, entry] = await open().add(A, `${fits}😀`);
    expect(entry?.name).toBe(fits);
  });

  test("bad identity is INVALID_KEY and has is false", async () => {
    const store = open();
    expect((await store.add("nope", "Sam"))[0]?.code).toBe(BlockError.INVALID_KEY);
    expect((await store.remove(["nope"]))[0]?.code).toBe(BlockError.INVALID_KEY);
    expect(store.has("nope")).toBe(false);
  });

  test("a failed write is WRITE_FAILED and leaves the list unchanged", async () => {
    const store = createBlocksStore({
      dir,
      files: {
        ...files,
        renameSync: () => {
          throw new Error("disk full");
        },
      },
      paths,
    });
    expect((await store.add(A, "Sam"))[0]?.code).toBe(BlockError.WRITE_FAILED);
    expect(store.list()).toEqual([null, []]);
    expect(store.has(A)).toBe(false);
  });

  test.each(["{not json", "", "[]", '{"version":1,"blocked":[]}'])(
    "a damaged file (%j) lists empty, and a new block keeps the damaged file beside the new one",
    async (damaged) => {
      files.writeFileSync(blockedFile(), damaged);
      const store = open();
      expect(store.list()).toEqual([null, []]);
      await store.add(A, "Sam");
      await store.add(B, "Kari");
      expect(open().has(A)).toBe(true);
      expect(open().has(B)).toBe(true);
      expect(keptAside()).toEqual([damaged]);
    },
  );

  test("a file that could not be read once keeps its people blocked, also after a new block", async () => {
    await open().add(A, "Sam");
    const store = createBlocksStore({ dir, files: failingReads(files, { times: 1 }), paths });
    expect(store.has(A)).toBe(true);
    expect(store.has(A)).toBe(true);
    await store.add(B, "Kari");
    expect(open().has(A)).toBe(true);
    expect(open().has(B)).toBe(true);
    expect(keptAside()).toEqual([]);
  });

  test("a file that can never be read is moved aside, so blocking still works", async () => {
    await open().add(A, "Sam");
    const old = files.readFileSync(blockedFile(), "utf8");
    const store = createBlocksStore({
      dir,
      files: failingReads(files, { times: Infinity }),
      paths,
    });
    expect((await store.add(B, "Kari"))[0]).toBeNull();
    expect(store.has(B)).toBe(true);
    expect(open().has(B)).toBe(true);
    expect(keptAside()).toEqual([old]);
  });

  test("a new file that cannot be written leaves the damaged one in place", async () => {
    files.writeFileSync(blockedFile(), "{not json");
    function writeFileSync() {
      throw new Error("disk full");
    }
    const store = createBlocksStore({ dir, files: { ...files, writeFileSync }, paths });
    expect((await store.add(A, "Sam"))[0]?.code).toBe(BlockError.WRITE_FAILED);
    expect(files.readFileSync(blockedFile(), "utf8")).toBe("{not json");
    expect(keptAside()).toEqual([]);
  });

  test("a damaged file says so before anybody is looked up", async () => {
    await open().add(A, "Sam");
    expect(open().damage()).toBeUndefined();
    files.writeFileSync(blockedFile(), "{not json");
    const store = open();
    expect([store.damage(), store.has(A)]).toEqual(["restored", true]);
    files.rmSync(`${blockedFile()}.last`);
    expect(open().damage()).toBe("lost");
  });

  test("a file that cannot be read, and no whole copy: it says so while nobody counts as blocked", async () => {
    await open().add(A, "Sam");
    let isBroken = true;
    const readFileSync = (target: string, encoding: "utf8") => {
      if (isBroken) throw new Error("EIO");
      return files.readFileSync(target, encoding);
    };
    const store = createBlocksStore({
      dir,
      files: { ...files, readFileSync } as unknown as typeof files,
      paths,
    });
    expect([store.has(A), store.damage()]).toEqual([false, "lost"]);
    isBroken = false;
    expect([store.has(A), store.damage()]).toEqual([true, undefined]);
  });

  test("entries with a bad identity, name or time are dropped", () => {
    files.mkdirSync(dir, { recursive: true });
    files.writeFileSync(
      path.join(dir, "blocked.json"),
      JSON.stringify({
        version: 1,
        blocked: {
          [A]: { name: "Sam", at: 1 },
          nope: { name: "Bad", at: 1 },
          [B]: { name: "  ", at: 1 },
          ["c".repeat(64)]: { name: "NoTime" },
        },
      }),
    );
    expect(open().list()).toEqual([null, [{ identity: A, name: "Sam", at: 1 }]]);
  });
});

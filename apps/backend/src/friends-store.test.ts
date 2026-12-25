import path from "node:path";
import { beforeEach, describe, expect, test } from "vite-plus/test";
import { FriendError } from "@justus/core";
import { createFakeFiles, type FakeFiles } from "../test/fakes/fake-files";
import type { Paths } from "./ports/files";
import { createFriendsStore } from "./friends-store";

const A = "a".repeat(64);
const B = "b".repeat(64);

const paths: Paths = path;

let files: FakeFiles;
let dir = "";
beforeEach(() => {
  files = createFakeFiles();
  dir = files.mkdtempSync(path.join("/", "friends-"));
});

function open() {
  return createFriendsStore({ dir, files, paths });
}

describe("friends store", () => {
  test("add then list", async () => {
    const store = open();
    expect(store.list()).toEqual([null, []]);
    expect(await store.add(A, "Sam")).toEqual([null, { identity: A, name: "Sam" }]);
    expect(store.list()).toEqual([null, [{ identity: A, name: "Sam" }]]);
  });

  test("rename changes the name and survives a restart", async () => {
    const store = open();
    await store.add(A, "Ben B");
    expect(await store.rename(A, "  Ben ")).toEqual([null, { identity: A, name: "Ben" }]);
    expect(store.list()).toEqual([null, [{ identity: A, name: "Ben" }]]);
    expect(open().list()).toEqual([null, [{ identity: A, name: "Ben" }]]);
  });

  test("rename accepts an uppercase identity and cuts a long name", async () => {
    const store = open();
    await store.add(A, "Sam");
    const [e, friend] = await store.rename("A".repeat(64), "x".repeat(60));
    expect(e).toBeNull();
    expect(friend).toEqual({ identity: A, name: "x".repeat(40) });
  });

  test("a name is never cut in the middle of an emoji", async () => {
    const store = open();
    const added = "x".repeat(39);
    expect(await store.add(A, `${added}😀`)).toEqual([null, { identity: A, name: added }]);
    const renamed = "y".repeat(39);
    expect(await store.rename(A, `${renamed}😀`)).toEqual([null, { identity: A, name: renamed }]);
  });

  test("rename errors leave the file unchanged", async () => {
    const store = open();
    await store.add(A, "Sam");
    const file = path.join(dir, "friends.json");
    const before = files.readFileSync(file, "utf8");
    expect((await store.rename(A, "   "))[0]?.code).toBe(FriendError.NAME_REQUIRED);
    expect((await store.rename("nope", "Ben"))[0]?.code).toBe(FriendError.INVALID_KEY);
    expect((await store.rename(B, "Ben"))[0]?.code).toBe(FriendError.NOT_FOUND);
    expect(files.readFileSync(file, "utf8")).toBe(before);
    expect(store.list()).toEqual([null, [{ identity: A, name: "Sam" }]]);
  });

  test("a failed rename write keeps the old name", async () => {
    const store = createFriendsStore({
      dir,
      files: {
        ...files,
        renameSync: (from, to) => {
          if (String(to).endsWith("friends.json") && files.existsSync(to)) {
            throw new Error("disk full");
          }
          files.renameSync(from, to);
        },
      },
      paths,
    });
    await store.add(A, "Sam");
    expect((await store.rename(A, "Ben"))[0]?.code).toBe(FriendError.WRITE_FAILED);
    expect(store.list()).toEqual([null, [{ identity: A, name: "Sam" }]]);
  });

  test("remove takes a friend off and survives a restart", async () => {
    const store = open();
    await store.add(A, "Sam");
    await store.add(B, "Ben");
    expect(await store.remove(A)).toEqual([null, { removed: true }]);
    expect(store.list()).toEqual([null, [{ identity: B, name: "Ben" }]]);
    expect(open().list()).toEqual([null, [{ identity: B, name: "Ben" }]]);
  });

  test("removing someone not saved is a no-op", async () => {
    const store = open();
    expect(await store.remove(A)).toEqual([null, { removed: false }]);
    expect(files.existsSync(path.join(dir, "friends.json"))).toBe(false);
  });

  test("remove accepts an uppercase identity", async () => {
    const store = open();
    await store.add(A, "Sam");
    expect(await store.remove("A".repeat(64))).toEqual([null, { removed: true }]);
    expect(store.list()).toEqual([null, []]);
  });

  test("remove with a bad key is INVALID_KEY", async () => {
    const [e] = await open().remove("nope");
    expect(e?.code).toBe(FriendError.INVALID_KEY);
  });

  test("a failed remove write keeps the friend", async () => {
    const store = createFriendsStore({
      dir,
      files: {
        ...files,
        renameSync: (from, to) => {
          if (files.existsSync(to)) throw new Error("disk full");
          files.renameSync(from, to);
        },
      },
      paths,
    });
    await store.add(A, "Sam");
    const [e] = await store.remove(A);
    expect(e?.code).toBe(FriendError.WRITE_FAILED);
    expect(store.list()).toEqual([null, [{ identity: A, name: "Sam" }]]);
    expect(open().list()).toEqual([null, [{ identity: A, name: "Sam" }]]);
  });

  test("survives a restart", async () => {
    await open().add(A, "Sam");
    expect(open().list()).toEqual([null, [{ identity: A, name: "Sam" }]]);
  });

  test("trims and truncates to 40", async () => {
    const store = open();
    const [, f1] = await store.add(A, "  Sam  ");
    expect(f1?.name).toBe("Sam");
    const [, f2] = await store.add(B, "x".repeat(60));
    expect(f2?.name).toBe("x".repeat(40));
  });

  test("empty name is NAME_REQUIRED", async () => {
    const [e] = await open().add(A, "   ");
    expect(e?.code).toBe(FriendError.NAME_REQUIRED);
  });

  test("bad identity is INVALID_KEY", async () => {
    const [e] = await open().add("nope", "Sam");
    expect(e?.code).toBe(FriendError.INVALID_KEY);
  });

  test("uppercase identity is stored lowercased", async () => {
    const store = open();
    expect(await store.add("A".repeat(64), "Sam")).toEqual([null, { identity: A, name: "Sam" }]);
  });

  test("adding an existing identity returns the original name", async () => {
    const store = open();
    await store.add(A, "Sam");
    expect(await store.add(A, "Other")).toEqual([null, { identity: A, name: "Sam" }]);
  });

  test("corrupt file lists empty and add writes a valid file", async () => {
    files.writeFileSync(path.join(dir, "friends.json"), "{not json");
    const store = open();
    expect(store.list()).toEqual([null, []]);
    await store.add(A, "Sam");
    expect(open().list()).toEqual([null, [{ identity: A, name: "Sam" }]]);
  });

  test("entries with a bad identity or name are dropped", () => {
    files.writeFileSync(
      path.join(dir, "friends.json"),
      JSON.stringify({
        version: 1,
        friends: { bad: { name: "X" }, [A]: { name: "Sam" }, [B]: { name: " " } },
      }),
    );
    expect(open().list()).toEqual([null, [{ identity: A, name: "Sam" }]]);
  });

  test("a failed write is WRITE_FAILED and leaves the list unchanged", async () => {
    const store = createFriendsStore({
      dir,
      files: {
        ...files,
        existsSync: () => false,
        writeFileSync: () => {
          throw new Error("disk full");
        },
        mkdirSync: () => undefined,
      },
      paths,
    });
    const [e] = await store.add(A, "Sam");
    expect(e?.code).toBe(FriendError.WRITE_FAILED);
    expect(store.list()).toEqual([null, []]);
  });
});

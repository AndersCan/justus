import { expect, test } from "vite-plus/test";
import { createFakeFiles } from "../../test/fakes/fake-files.ts";
import type { Files } from "../ports/files.ts";
import { type ClearedRef, createClearedList } from "./cleared-list.ts";

const FILE = "/data/justus/cleared.json";

function refOf(id: string): ClearedRef {
  return { folderId: "trip", driveKey: "adas-drive", id };
}

const beach = refOf("beach");
const cabin = refOf("cabin");

function filesWith(text: string): Files {
  const fs = createFakeFiles();
  fs.mkdirSync("/data/justus", { recursive: true });
  fs.writeFileSync(FILE, text);
  return fs;
}

test("what was changed is there after a restart, for the start to settle", () => {
  const fs = createFakeFiles();
  const list = createClearedList({ fs, file: FILE });
  list.add([beach, { ...beach, driveKey: "bens-drive" }]);
  list.add([cabin]);
  list.setCleanupOwed(true);
  const next = createClearedList({ fs, file: FILE });
  const owed = next.owed().map(({ driveKey, id }) => `${driveKey} ${id}`);
  expect(owed.sort((left, right) => left.localeCompare(right))).toEqual([
    "adas-drive beach",
    "adas-drive cabin",
    "bens-drive beach",
  ]);
  expect(next.isCleanupOwed()).toBe(true);
});

test("only what an earlier run left is owed", () => {
  const fs = createFakeFiles();
  createClearedList({ fs, file: FILE }).add([beach]);
  const list = createClearedList({ fs, file: FILE });
  list.add([cabin]);
  expect(list.owed().map(({ id }) => id)).toEqual(["beach"]);
  list.remove(beach);
  list.add([beach]);
  expect(list.owed()).toEqual([]);
});

test("a held photo is not removed, only kept", () => {
  const list = createClearedList({ fs: createFakeFiles(), file: FILE });
  list.hold([beach, cabin]);
  list.add([beach, cabin]);
  list.remove(beach);
  expect(list.has(beach)).toBe(true);
  list.keep([beach]);
  expect(list.has(beach)).toBe(false);
  list.letGo([cabin]);
  list.remove(cabin);
  expect(list.has(cabin)).toBe(false);
});

test("killed while the file is written, the old content is there, whole", () => {
  const fs = createFakeFiles();
  createClearedList({ fs, file: FILE }).add([beach]);
  const cut: Files = {
    ...fs,
    writeFileSync(to, data) {
      fs.writeFileSync(to, String(data).slice(0, 20));
      throw new Error("killed");
    },
  };
  const list = createClearedList({ fs: cut, file: FILE });
  expect(() => list.add([cabin])).toThrow("killed");
  expect(list.has(cabin)).toBe(false);
  expect(createClearedList({ fs, file: FILE }).owed()).toEqual([beach]);
});

const good = { folderId: "trip", driveKey: "adas-drive", ids: ["beach"] };

test.each([
  ["not JSON", '{"version":1,"gro'],
  ["empty", ""],
  ["a list", "[]"],
  ["a newer version", { version: 2, isCleanupOwed: false, groups: [good] }],
  ["no groups", { version: 1, isCleanupOwed: false }],
  ["a clean-up that is no yes or no", { version: 1, isCleanupOwed: 1, groups: [good] }],
  ["no drive", { version: 1, isCleanupOwed: false, groups: [{ ...good, driveKey: undefined }] }],
  ["one bad id", { version: 1, isCleanupOwed: false, groups: [{ ...good, ids: ["beach", 1] }] }],
  ["one bad group", { version: 1, isCleanupOwed: false, groups: [good, null] }],
])("a damaged file clears nothing, and the list works again: %s", (_name, content) => {
  const fs = filesWith(typeof content === "string" ? content : JSON.stringify(content));
  const list = createClearedList({ fs, file: FILE });
  expect(list.owed()).toEqual([]);
  expect(list.has(beach)).toBe(false);
  list.add([cabin]);
  expect(createClearedList({ fs, file: FILE }).owed()).toEqual([cabin]);
});

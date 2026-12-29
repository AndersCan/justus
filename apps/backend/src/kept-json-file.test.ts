import { posix } from "node:path";
import { beforeEach, expect, test, vi } from "vite-plus/test";
import { createFakeFiles, type FakeFiles } from "../test/fakes/fake-files";
import { failingReads } from "../test/fakes/failing-reads";
import { createKeptJsonFile } from "./kept-json-file";
import type { Files } from "./ports/files";

let files: FakeFiles;
beforeEach(() => {
  files = createFakeFiles();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

function open(used: Files = files) {
  return createKeptJsonFile<string[]>({
    dir: "/saved",
    name: "users.json",
    files: used,
    paths: posix,
    empty: [],
    fromJson: (parsed) => (Array.isArray(parsed) ? parsed.map(String) : undefined),
    toJson: (users) => users,
  });
}

const textOf = (name: string) => String(files.readFileSync(`/saved/${name}`, "utf8"));

test("the new file is on the disk before it takes the place of the old one", () => {
  const steps: string[] = [];
  const names = new Map<number, string>();
  const watched = {
    ...files,
    openSync(target: string, mode: "r") {
      const handle = files.openSync(target, mode);
      names.set(Number(handle), target);
      return handle;
    },
    fsyncSync(handle: number) {
      steps.push(`fsync ${names.get(handle)}`);
      files.fsyncSync(handle);
    },
    renameSync(from: string, to: string) {
      steps.push(`rename ${from} ${to}`);
      files.renameSync(from, to);
    },
  } as unknown as Files;
  open(watched).save(["ada"]);
  expect(steps).toEqual([
    "fsync /saved/users.json.tmp",
    "rename /saved/users.json.tmp /saved/users.json",
    "rename /saved/users.json.last.tmp /saved/users.json.last",
  ]);
});

test("a file that could not reach the disk leaves the old one", () => {
  open().save(["ada"]);
  const full = {
    ...files,
    fsyncSync() {
      throw new Error("EIO");
    },
  };
  const users = open(full);
  expect(users.load()).toEqual(["ada"]);
  expect(() => users.save(["ada", "ben"])).toThrow("EIO");
  expect(users.load()).toEqual(["ada"]);
  expect(open().load()).toEqual(["ada"]);
});

test("a file that is gone reads as the last good copy, and a first start as empty", () => {
  const first = open();
  expect([first.load(), first.damage()]).toEqual([[], undefined]);
  first.save(["ada"]);
  files.rmSync("/saved/users.json");
  const later = open();
  expect([later.load(), later.damage()]).toEqual([["ada"], "restored"]);
});

test("a damaged file whose copy cannot be read now is not called lost: the next load tries again", () => {
  open().save(["ada"]);
  files.writeFileSync("/saved/users.json", "[");
  let isBroken = true;
  const flaky = {
    ...files,
    readFileSync(target: string, encoding: "utf8") {
      if (isBroken && target.endsWith(".last")) throw new Error("EIO");
      return files.readFileSync(target, encoding);
    },
  } as unknown as Files;
  const users = open(flaky);
  expect([users.load(), users.isUnreadable(), users.damage()]).toEqual([[], true, undefined]);
  expect(users.damageToTell()).toBe("lost");
  isBroken = false;
  expect([users.load(), users.isUnreadable(), users.damage()]).toEqual([
    ["ada"],
    false,
    "restored",
  ]);
});

test("a file that cannot be read now is told at once only when nothing stands in for it", () => {
  expect(open().damageToTell()).toBeUndefined();
  open().save(["ada"]);
  expect(open(failingReads(files, { times: 1 })).damageToTell()).toBeUndefined();
  const users = open(failingReads(files, { times: 2 }));
  expect([users.damageToTell(), users.damageToTell()]).toEqual(["lost", undefined]);
});

test("a file that stays unreadable reads as its copy, and is put aside when a new one is saved", () => {
  open().save(["ada"]);
  const users = open(failingReads(files, { times: 1 }));
  expect([users.load(), users.isUnreadable()]).toEqual([["ada"], true]);
  users.save(["ada", "ben"]);
  expect([users.damage(), users.isUnreadable()]).toEqual(["restored", false]);
  expect(textOf("users.json")).toBe('["ada","ben"]');
  expect(textOf("users.json.last")).toBe('["ada","ben"]');
  const aside = files
    .readdirSync("/saved")
    .map(String)
    .filter((name) => name.includes("damaged"));
  expect(aside.map(textOf)).toEqual(['["ada"]']);
});

/** A disk that takes the files, but not their copies. */
function withoutCopies(): Files {
  return {
    ...files,
    renameSync(from: string, to: string) {
      if (to.endsWith(".last")) throw new Error("ENOSPC");
      files.renameSync(from, to);
    },
  } as unknown as Files;
}

test("a copy that cannot be saved fails nothing", () => {
  open(withoutCopies()).save(["ada"]);
  expect(open().load()).toEqual(["ada"]);
});

test("an old copy that cannot be replaced is not used later as if it were the newest", () => {
  open().save(["eve"]);
  open(withoutCopies()).save(["mallory"]);
  files.writeFileSync("/saved/users.json", "[");
  const later = open();
  expect([later.load(), later.damage()]).toEqual([[], "lost"]);
});

test("a file from a Justus that kept no copy gets one when it is read, before any change", () => {
  files.mkdirSync("/saved", { recursive: true });
  files.writeFileSync("/saved/users.json", '["ada"]');
  expect(open().load()).toEqual(["ada"]);
  files.writeFileSync("/saved/users.json", '["ad');
  const later = open();
  expect([later.load(), later.damage()]).toEqual([["ada"], "restored"]);
});

test("a copy older than the whole file is replaced when the file is read", () => {
  open().save(["ada"]);
  files.writeFileSync("/saved/users.json", '["ben"]');
  expect(open().load()).toEqual(["ben"]);
  expect(textOf("users.json.last")).toBe('["ben"]');
});

test("a file is read also when its copy cannot be written", () => {
  files.mkdirSync("/saved", { recursive: true });
  files.writeFileSync("/saved/users.json", '["ada"]');
  function writeFileSync() {
    throw new Error("ENOSPC");
  }
  const users = open({ ...files, writeFileSync });
  expect([users.load(), users.damage()]).toEqual([["ada"], undefined]);
});

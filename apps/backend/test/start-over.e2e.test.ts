import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test } from "vite-plus/test";
import { unfinishedMoves } from "../src/albums/unfinished-moves.ts";
import type { Files } from "../src/ports/files.ts";
import { createStartOver, isSaved, type StartOverOptions } from "../src/start-over/start-over.ts";

let parent: string;
let storageDir: string;

function startOver(options: Partial<StartOverOptions> = {}) {
  return createStartOver({
    storageDir,
    files: fs as unknown as Files,
    paths: path,
    ...options,
  });
}

function left(): string[] {
  return fs.readdirSync(storageDir).toSorted();
}

const NOT_SAVED = ["backend.log", "beach.jpg", "justus.lock", "notes.json"];

beforeEach(() => {
  parent = fs.mkdtempSync(path.join(os.tmpdir(), "start-over-"));
  storageDir = path.join(parent, "Justus");
  fs.mkdirSync(path.join(storageDir, "corestore", "db"), { recursive: true });
  fs.mkdirSync(path.join(storageDir, "cache"));
  fs.writeFileSync(path.join(storageDir, "corestore", "db", "photos"), "photos");
  const saved = ["devices.json", "justus.json", "friends.json.last"];
  // Each can hold album keys too.
  const besides = ["last", "last.tmp", "tmp", "fresh", "fresh.tmp", "damaged-17"];
  const copies = besides.map((ending) => `justus.json.${ending}`);
  for (const file of [...saved, ...copies, ...NOT_SAVED]) {
    fs.writeFileSync(path.join(storageDir, file), file);
  }
});

afterEach(() => fs.rmSync(parent, { recursive: true, force: true }));

test("nothing goes when nobody asked for it, or who asked took it back", () => {
  const before = left();
  startOver().finish();
  startOver().ask();
  expect(startOver().isAsked()).toBe(true);
  startOver().cancel();
  startOver().finish();
  startOver().clearLeft();
  expect(left()).toEqual(before);
});

test("asking deletes nothing until the next start, which deletes everything Justus saved, and only that", () => {
  const before = left();
  startOver().ask();
  expect(left()).toEqual([...before, "start-over"].toSorted());
  startOver().finish();
  expect(left()).toEqual([...NOT_SAVED, "started-over-0"].toSorted());
  startOver().clearLeft();
  expect(left()).toEqual(NOT_SAVED);
  expect(startOver().isAsked()).toBe(false);
});

test("the person's own files with a name that Justus uses too stay, and those of Justus go", () => {
  const key = "a".repeat(64);
  const id = "b".repeat(32);
  const mine = {
    "converted.json": [{ from: "heic" }],
    "friends.json": [{ name: "Ada", phone: "555 0100" }],
    "friends.json.damaged-17": { ada: "555 0100" },
    "presence.json": { monday: "home" },
    "seen.json": { films: ["Alien"] },
    "profile-pictures/me.jpg": "me",
    "started-over-again/plan.txt": "plan",
  };
  const saved = {
    "blocked.json": { version: 1, blocked: {} },
    "converted.json.tmp": [{ photo: "a/b/c", folderId: "a", driveKey: key }],
    "deleted-photos.json": { version: 1, photos: [], ended: [], left: [] },
    "friends.json.last": { version: 1, friends: { [key]: { name: "Ada" } } },
    "presence.json.last": { [key]: 1 },
    "seen.json.last": { version: 1, known: {} },
    [`deleted-photos/${id}.thumb.jpg`]: "duck",
    [`profile-pictures/${key}.jpg`]: "ada",
    "profile-pictures/own.jpg": "own",
    [`video-adds/${key}-clip`]: "",
  };
  for (const [name, json] of Object.entries({ ...mine, ...saved })) {
    const file = path.join(storageDir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(json));
  }
  startOver().ask();
  startOver().finish();
  startOver().clearLeft();
  function isThere(name: string): boolean {
    return fs.existsSync(path.join(storageDir, name));
  }
  expect(Object.keys(mine).filter(isThere)).toEqual(Object.keys(mine));
  expect(Object.keys(saved).filter(isThere)).toEqual([]);
});

test("what a link points to outside the folder stays", () => {
  const outside = path.join(parent, "Pictures");
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, "beach.jpg"), "beach");
  fs.rmSync(path.join(storageDir, "cache"), { recursive: true });
  fs.symlinkSync(outside, path.join(storageDir, "cache"));
  startOver().ask();
  startOver().finish();
  startOver().clearLeft();
  expect(fs.readdirSync(outside)).toEqual(["beach.jpg"]);
  expect(left()).toEqual(NOT_SAVED);
});

test("a start that was cut off is done again, and nothing left is opened meanwhile", () => {
  startOver().ask();
  let moved = 0;
  const files = {
    ...fs,
    renameSync(from: string, to: string) {
      moved += 1;
      if (moved === 2) throw new Error("cut off");
      fs.renameSync(from, to);
    },
  } as unknown as Files;
  expect(() => startOver({ files }).finish()).toThrow("cut off");
  expect(startOver().isAsked()).toBe(true);
  startOver().finish();
  startOver().clearLeft();
  expect(left()).toEqual(NOT_SAVED);
});

test("a folder that is not there yet has nothing to clear", () => {
  fs.rmSync(storageDir, { recursive: true });
  startOver().finish();
  startOver().clearLeft();
  expect(fs.existsSync(storageDir)).toBe(false);
});

test("the keys of an album whose move did not finish go too", () => {
  const moves = unfinishedMoves(fs as unknown as Files, { dir: storageDir, join: path.join });
  const albumId = "mjq1x2ab-5f0c2a9b";
  const mark = `${"b".repeat(64)} ${"c".repeat(64)}\n`;
  fs.writeFileSync(path.join(storageDir, `unfinished-move-${albumId}`), mark);
  expect(moves.albums()).toEqual([albumId]);
  startOver().ask();
  startOver().finish();
  startOver().clearLeft();
  expect(left()).toEqual(NOT_SAVED);
});

test("a file with a name of its own is not Justus's", () => {
  const names = [
    "corestore",
    "seen.json.tmp",
    "justus.json.last",
    "justus.json.last.tmp",
    "convert-crash-1.2.3.json",
    "convert-crash-1.2.3.json.tmp",
    "justus",
    "corestore.old",
    "photos.json",
    "unfinished",
    "friends.json.bak",
    "helper.json.old.txt",
    "x",
  ];
  expect(names.filter(isSaved)).toEqual([
    "corestore",
    "seen.json.tmp",
    "justus.json.last",
    "justus.json.last.tmp",
    "convert-crash-1.2.3.json",
    "convert-crash-1.2.3.json.tmp",
  ]);
});

test("what a phone keeps in the folder next to it goes too, and what the app itself put there stays", () => {
  const cacheDir = path.join(parent, "bare-cache");
  const ours = ["photos/beach.jpg", "uploads/a", "shared-out/b/c.jpg", "shared-in/batch-1/d.jpg"];
  const apps = ["asset-cache/addon", "imports/e.jpg", "shared-in/.batch-2/f.jpg", "videos/g.mp4"];
  for (const file of [...ours, ...apps]) {
    fs.mkdirSync(path.dirname(path.join(cacheDir, file)), { recursive: true });
    fs.writeFileSync(path.join(cacheDir, file), file);
  }
  for (const file of ["upload-1.jpg", "justus-log-17.jsonl"]) {
    fs.writeFileSync(path.join(cacheDir, file), file);
  }
  startOver({ cacheDir }).finish();
  expect(fs.existsSync(path.join(cacheDir, "photos/beach.jpg"))).toBe(true);
  startOver({ cacheDir }).ask();
  startOver({ cacheDir }).finish();
  startOver({ cacheDir }).clearLeft();
  const files = fs.readdirSync(cacheDir, { recursive: true, withFileTypes: true });
  const paths = files.flatMap((entry) => {
    return entry.isFile() ? [path.relative(cacheDir, path.join(entry.parentPath, entry.name))] : [];
  });
  expect(paths.toSorted()).toEqual(apps);
  expect(fs.readdirSync(path.join(cacheDir, "shared-in"))).toEqual([".batch-2"]);
  expect(left()).toEqual(NOT_SAVED);
});

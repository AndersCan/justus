import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test } from "vite-plus/test";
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
  for (const file of ["devices.json", "justus.json", "justus.json.damaged-17", ...NOT_SAVED]) {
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

test("a file with a name of its own is not Justus's", () => {
  const names = ["corestore", "seen.json.tmp", "justus", "corestore.old", "photos.json", "x"];
  expect(names.filter(isSaved)).toEqual(["corestore", "seen.json.tmp"]);
});

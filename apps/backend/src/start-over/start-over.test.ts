import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test } from "vite-plus/test";
import type { Files } from "../ports/files";
import { createStartOver, type StartOverOptions } from "./start-over";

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
  return fs.readdirSync(storageDir).sort();
}

beforeEach(() => {
  parent = fs.mkdtempSync(path.join(os.tmpdir(), "start-over-"));
  storageDir = path.join(parent, "Justus");
  fs.mkdirSync(path.join(storageDir, "corestore", "db"), { recursive: true });
  fs.mkdirSync(path.join(storageDir, "cache"));
  fs.writeFileSync(path.join(storageDir, "corestore", "db", "photos"), "photos");
  for (const file of ["devices.json", "justus.lock", "backend.log"]) {
    fs.writeFileSync(path.join(storageDir, file), file);
  }
});

afterEach(() => fs.rmSync(parent, { recursive: true, force: true }));

test("nothing goes when nobody asked for it", () => {
  const before = left();
  startOver().finish();
  expect(left()).toEqual(before);
  expect(startOver().isAsked()).toBe(false);
});

test("asking deletes nothing until the next start, which deletes everything once", () => {
  const before = left();
  startOver().ask();
  expect(left()).toEqual([...before, "start-over"].sort());
  expect(startOver().isAsked()).toBe(true);
  startOver().finish();
  expect(left()).toEqual(["backend.log", "justus.lock"]);
  expect(startOver().isAsked()).toBe(false);
});

test("nothing outside the folder goes, also what a link in it points to", () => {
  const outside = path.join(parent, "Pictures");
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, "beach.jpg"), "beach");
  fs.symlinkSync(outside, path.join(storageDir, "link"));
  startOver().ask();
  startOver().finish();
  expect(fs.readdirSync(outside)).toEqual(["beach.jpg"]);
  expect(left()).toEqual(["backend.log", "justus.lock"]);
});

test("a start that was cut off is done again", () => {
  startOver().ask();
  let deleted = 0;
  const files = {
    ...fs,
    rmSync(file: string, options: fs.RmOptions) {
      deleted += 1;
      if (deleted === 2) throw new Error("cut off");
      fs.rmSync(file, options);
    },
  } as unknown as Files;
  expect(() => startOver({ files }).finish()).toThrow("cut off");
  expect(startOver().isAsked()).toBe(true);
  startOver().finish();
  expect(left()).toEqual(["backend.log", "justus.lock"]);
});

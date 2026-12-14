import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
// @ts-expect-error check-play-listing.mjs is a plain script without type declarations
import { readListing, unsafeListDir, unsafeReadFile } from "./check-play-listing.mjs";
import { expect, test } from "vite-plus/test";

interface WriteOptions {
  text: string;
}

test("readListing reads the limited text files, sorted", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "listing-"));
  function write(rel: string, options: WriteOptions) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), options.text);
  }
  write("en-US/title.txt", { text: "T" });
  write("en-US/short_description.txt", { text: "S" });
  write("en-US/video.txt", { text: "V" });
  write("en-US/changelogs/2.txt", { text: "two" });
  write("en-US/changelogs/10.txt", { text: "ten" });
  write("en-US/images/x.png", { text: "png" });
  write("README", { text: "readme" });
  expect(readListing(dir)).toEqual([
    { path: path.join(dir, "en-US/title.txt"), text: "T" },
    { path: path.join(dir, "en-US/short_description.txt"), text: "S" },
    { path: path.join(dir, "en-US/changelogs/10.txt"), text: "ten" },
    { path: path.join(dir, "en-US/changelogs/2.txt"), text: "two" },
  ]);
});

test("unsafeListDir gives no entries for a missing folder", () => {
  expect(unsafeListDir(path.join("no-such-listing-folder", "images"))).toEqual([]);
});

test("unsafeReadFile returns the file's bytes", () => {
  const script = fileURLToPath(new URL("./check-play-listing.mjs", import.meta.url));
  expect(unsafeReadFile(script).toString("utf8", 0, 6)).toBe("import");
});

test("the committed listing passes the check", () => {
  const script = fileURLToPath(new URL("./check-play-listing.mjs", import.meta.url));
  const stdout = execFileSync(process.execPath, [script], { encoding: "utf8" });
  expect(stdout).toBe(
    "Play listing text: 3 file(s) within Play's limits.\nPlay listing images: sevenInchScreenshots 5, tenInchScreenshots 5, chromebookScreenshots 5 valid.\n",
  );
});

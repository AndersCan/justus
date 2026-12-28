import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "vite-plus/test";
import {
  draftIds,
  IMAGES_DIR,
  screenshotFiles,
  SHOTS_MANIFEST,
  STORE_SHOTS,
  unsafeListDir,
} from "./check-copy-release.ts";

const ownerLine =
  "Text: review it against docs/voice.md and the code, then set status to approved in en.json. Screenshots: only the owner sets approved in store-screenshots.json.\n";

function run(...args: string[]) {
  return spawnSync("node", ["scripts/check-copy-release.ts", ...args], { encoding: "utf8" });
}

test("STORE_SHOTS matches SCREENSHOTS in the Fastfile and the manifest keys", () => {
  const fastfile = fs.readFileSync("apps/android/fastlane/Fastfile", "utf8");
  const match = /^SCREENSHOTS = %w\[([^\]]+)\]/m.exec(fastfile);
  expect(match?.[1]?.split(/\s+/)).toEqual(STORE_SHOTS);
  const file = JSON.parse(fs.readFileSync("apps/android/fastlane/store-screenshots.json", "utf8"));
  const phoneKeys: string[] = [];
  const pathKeys: string[] = [];
  for (const key of Object.keys(file)) (key.includes("/") ? pathKeys : phoneKeys).push(key);
  expect(phoneKeys).toEqual(STORE_SHOTS);
  // Every other key names a checked-in large-screen PNG by its path.
  const checkedIn = screenshotFiles(IMAGES_DIR).filter(
    (name) => !name.startsWith("phoneScreenshots/"),
  );
  pathKeys.sort();
  checkedIn.sort();
  expect(pathKeys).toEqual(checkedIn);
});

test("store-listing.json images are the STORE_SHOTS ids, in order", () => {
  const listing = JSON.parse(fs.readFileSync("store-listing.json", "utf8"));
  expect(listing.images.map((image: { id: string }) => image.id)).toEqual(STORE_SHOTS);
});

test("the app and store gates never print the release-note section error", () => {
  for (const scope of ["app", "store"]) {
    const lines = run(scope).stderr.split("\n");
    expect(lines.filter((line) => line.includes("section"))).toEqual([]);
  }
});

test("CLI exits 2 for a bad scope, 1 while drafts remain, 0 when approved", () => {
  const catalogue = JSON.parse(fs.readFileSync("apps/web/src/copy/en.json", "utf8"));
  const manifest = JSON.parse(fs.readFileSync(SHOTS_MANIFEST, "utf8"));
  // A text or screenshot is a draft from its change until it is approved.
  const storeDrafts = draftIds(catalogue, { prefix: "store." });
  const shotDrafts = Object.keys(manifest).filter((name) => manifest[name].approved !== true);
  const store = storeDrafts.length + shotDrafts.length > 0 ? 1 : 0;
  const app = draftIds(catalogue).length > storeDrafts.length ? 1 : 0;
  expect([run().status, run("nope").status, run("app").status, run("store").status]).toEqual([
    2,
    2,
    app,
    store,
  ]);
});

test("unsafeListDir reads the checked-in images, and none for a missing folder", () => {
  const folders: string[] = [];
  for (const folder of unsafeListDir(IMAGES_DIR)) {
    if (folder.name.endsWith("Screenshots")) folders.push(folder.name);
  }
  expect(folders.sort()).toEqual([
    "chromebookScreenshots",
    "phoneScreenshots",
    "sevenInchScreenshots",
    "tenInchScreenshots",
  ]);
  expect(unsafeListDir("no/such/folder")).toEqual([]);
});

test("the note gate reads the changelog file, fails on a missing section or a bad version", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "changelog-"));
  const file = `${dir}/CHANGELOG.md`;
  const longNote = "x".repeat(600);
  fs.writeFileSync(file, `## 0.3.0\n- [user]: ${longNote}\n`);
  const longRun = run("note", "0.3.0", file);
  const missingRun = run("note", "0.4.0", file);
  expect({ long: longRun.stderr, missing: missingRun.stderr }).toEqual({
    long: "Release note line over 500 characters: " + "x".repeat(40) + "…\n" + ownerLine,
    missing:
      'No "## 0.4.0" section in apps/android/CHANGELOG.md; run bumpy version first.\n' + ownerLine,
  });
  const noFileStatus = run("note", "0.4.0", `${dir}/none.md`).status;
  const noVersionStatus = run("note").status;
  const badVersionStatus = run("note", "oops").status;
  fs.writeFileSync(file, "## 0.3.0\n- [user]: Fine.\n");
  const approvedStatus = run("note", "0.3.0", file).status;
  fs.rmSync(dir, { recursive: true });
  expect({
    long: longRun.status,
    missing: missingRun.status,
    noFile: noFileStatus,
    noVersion: noVersionStatus,
    badVersion: badVersionStatus,
    approved: approvedStatus,
  }).toEqual({ long: 1, missing: 1, noFile: 1, noVersion: 2, badVersion: 2, approved: 0 });
});

test("every way to production checks the app text, and an internal release does not", () => {
  const gated: string[] = [];
  for (const name of fs.readdirSync(".github/workflows")) {
    const workflow = fs.readFileSync(`.github/workflows/${name}`, "utf8");
    if (workflow.includes("node scripts/check-copy-release.ts app")) gated.push(name);
  }
  gated.sort();
  expect(gated).toEqual(["promote-android.yml", "release.yml", "submit-ios.yml"]);
});

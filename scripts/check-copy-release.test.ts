import {
  STORE_SHOTS,
  draftIds,
  draftShots,
  noteInput,
  releaseProblems,
  screenshotFiles,
  unmanifestedShots,
  unsafeListDir,
  IMAGES_DIR,
  // @ts-expect-error check-copy-release.mjs is a plain script without type declarations
} from "./check-copy-release.mjs";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { expect, test } from "vite-plus/test";

const entry = (status: string) => ({ text: "x", status, where: "w", who: "w", screen: "" });
const catalogue = {
  "album.a": entry("approved"),
  "album.b": entry("draft"),
  "store.title": entry("approved"),
  "store.short_description": entry("draft"),
};
const manifest = {
  "01_share": { approved: true },
  "02_direct": { approved: false },
  "03_you_decide": {},
};
const allShots = Object.fromEntries(
  (STORE_SHOTS as string[]).map((name) => [name, { approved: true }]),
);

test("draftIds lists non-approved ids, optionally by prefix", () => {
  expect(draftIds(catalogue)).toEqual(["album.b", "store.short_description"]);
  expect(draftIds(catalogue, "store.")).toEqual(["store.short_description"]);
});

test("draftShots lists screenshots without approved: true", () => {
  expect(draftShots(manifest)).toEqual(["02_direct", "03_you_decide", "04_app_lock", "05_help"]);
});

test("a screenshot missing from the manifest, or an empty manifest, is unapproved", () => {
  expect(draftShots({})).toEqual(STORE_SHOTS);
  expect(draftShots({ ...allShots, "05_help": undefined })).toEqual(["05_help"]);
});

test("STORE_SHOTS matches SCREENSHOTS in the Fastfile and the manifest keys", () => {
  const fastfile = fs.readFileSync("apps/android/fastlane/Fastfile", "utf8");
  const match = /^SCREENSHOTS = %w\[([^\]]+)\]/m.exec(fastfile);
  expect(match?.[1]?.split(/\s+/)).toEqual(STORE_SHOTS);
  const file = JSON.parse(fs.readFileSync("apps/android/fastlane/store-screenshots.json", "utf8"));
  expect(Object.keys(file)).toEqual(STORE_SHOTS);
});

test("store-listing.json images are the STORE_SHOTS ids, in order", () => {
  const listing = JSON.parse(fs.readFileSync("store-listing.json", "utf8"));
  expect(listing.images.map((image: { id: string }) => image.id)).toEqual(STORE_SHOTS);
});

test("CLI exits 2 for a bad scope, 1 while drafts remain, 0 when approved", () => {
  const run = (...args: string[]) => spawnSync("node", ["scripts/check-copy-release.mjs", ...args]);
  expect(run().status).toBe(2);
  expect(run("nope").status).toBe(2);
  expect(run("app").status).toBe(1);
  // The large-screen PNGs are checked in but no manifest entry approves them, so the gate fails.
  expect(run("store").status).toBe(1);
});

test("unmanifestedShots flags every screenshot the manifest cannot approve", () => {
  const files = [
    "phoneScreenshots/01_share.png",
    "phoneScreenshots/99_extra.png",
    "sevenInchScreenshots/01_share.png",
  ];
  expect(unmanifestedShots(files)).toEqual([
    "phoneScreenshots/99_extra.png",
    "sevenInchScreenshots/01_share.png",
  ]);
});

test("screenshotFiles reads PNGs from *Screenshots folders only", () => {
  const dirs: Record<string, { name: string; isDirectory: () => boolean }[]> = {
    "/images": [
      { name: "icon.png", isDirectory: () => false },
      { name: "sevenInchScreenshots", isDirectory: () => true },
      { name: "featureGraphic", isDirectory: () => true },
      { name: "notes.Screenshots", isDirectory: () => false },
    ],
    "/images/notes.Screenshots": [{ name: "02_x.png", isDirectory: () => false }],
    "/images/sevenInchScreenshots": [
      { name: "01_album.png", isDirectory: () => false },
      { name: "notes.txt", isDirectory: () => false },
    ],
  };
  function listDir(dir: string) {
    return dirs[dir] ?? [];
  }
  expect(screenshotFiles("/images", { listDir })).toEqual(["sevenInchScreenshots/01_album.png"]);
});

test("unsafeListDir reads the checked-in images, and none for a missing folder", () => {
  const folders: string[] = [];
  for (const folder of unsafeListDir(IMAGES_DIR)) {
    if (folder.name.endsWith("Screenshots")) folders.push(folder.name);
  }
  expect(folders.sort()).toEqual([
    "chromebookScreenshots",
    "sevenInchScreenshots",
    "tenInchScreenshots",
  ]);
  expect(unsafeListDir("no/such/folder")).toEqual([]);
});

test("store scope names screenshots in other folders without a manifest entry", () => {
  expect(
    releaseProblems({
      catalogue: {},
      manifest: allShots,
      scope: "store",
      shotFiles: ["phoneScreenshots/01_share.png", "tenInchScreenshots/01_album.png"],
    }),
  ).toEqual(["Store screenshots not approved: tenInchScreenshots/01_album.png"]);
});

test("app scope names draft app ids and ignores store ids", () => {
  expect(releaseProblems({ catalogue, manifest, scope: "app" })).toEqual([
    "Draft app text: album.b",
  ]);
});

test("store scope names draft listing text and screenshots", () => {
  expect(releaseProblems({ catalogue, manifest, scope: "store" })).toEqual([
    "Draft store listing text: store.short_description",
    "Store screenshots not approved: 02_direct, 03_you_decide, 04_app_lock, 05_help",
  ]);
});

test("all approved passes in both scopes", () => {
  const ok = {
    catalogue: { "album.a": entry("approved"), "store.title": entry("approved") },
    manifest: allShots,
  };
  expect(releaseProblems({ ...ok, scope: "app" })).toEqual([]);
  expect(releaseProblems({ ...ok, scope: "store" })).toEqual([]);
});

test("note scope refuses a [user] line Play cannot show", () => {
  const long = "x".repeat(499);
  const base = { catalogue: {}, manifest: {}, scope: "note" };
  expect(releaseProblems({ ...base, noteLines: ["ok", long] })).toEqual([
    `Release note line over 500 characters: ${long.slice(0, 40)}…`,
  ]);
  expect(releaseProblems({ ...base, noteLines: ["ok"] })).toEqual([]);
});

test("note scope refuses a [user] line the note leaves out to stay within 500 characters", () => {
  const [x, y, z] = ["x".repeat(300), "y".repeat(250), "z".repeat(190)];
  const base = { catalogue: {}, manifest: {}, scope: "note" };
  expect(releaseProblems({ ...base, noteLines: [x, y, z] })).toEqual([
    `Release note line left out by the 500-character Play limit: ${y.slice(0, 40)}…`,
  ]);
});

test("note scope keeps a [user] line that makes exactly 500 characters", () => {
  const exact = "x".repeat(498);
  expect(
    releaseProblems({ catalogue: {}, manifest: {}, scope: "note", noteLines: [exact] }),
  ).toEqual([]);
});

test("noteInput fails when the version has no changelog section, passes when it has one", () => {
  expect(noteInput("", "0.3.0").problem).toContain('No "## 0.3.0" section');
  expect(noteInput("## 0.2.0\n- [user]: Old.\n", "v0.3.0").problem).toContain('"## 0.3.0"');
  expect(noteInput("## 0.3.0\n- *(patch)* Tidy.\n", "0.3.0")).toEqual({
    noteLines: [],
    problem: undefined,
  });
  expect(
    noteInput("## 0.3.0\n- [user]: New.\n## 0.2.0\n- [user]: Old.\n", "0.3.0").noteLines,
  ).toEqual(["New."]);
});

test("the note gate reads the changelog file, fails on a missing section or a bad version", () => {
  const dir = fs.mkdtempSync(`${process.env.TMPDIR ?? "/tmp"}/changelog-`);
  const file = `${dir}/CHANGELOG.md`;
  fs.writeFileSync(file, `## 0.3.0\n- [user]: ${"x".repeat(600)}\n`);
  const run = (...args: string[]) =>
    spawnSync("node", ["scripts/check-copy-release.mjs", ...args], { encoding: "utf8" });
  const long = run("note", "0.3.0", file);
  expect(long.status).toBe(1);
  expect(long.stderr).toContain("Release note line over 500");
  const missing = run("note", "0.4.0", file);
  expect(missing.status).toBe(1);
  expect(missing.stderr).toContain('No "## 0.4.0" section');
  expect(run("note", "0.4.0", `${dir}/none.md`).status).toBe(1);
  expect(run("note").status).toBe(2);
  expect(run("note", "oops").status).toBe(2);
  fs.writeFileSync(file, "## 0.3.0\n- [user]: Fine.\n");
  expect(run("note", "0.3.0", file).status).toBe(0);
  fs.rmSync(dir, { recursive: true });
});

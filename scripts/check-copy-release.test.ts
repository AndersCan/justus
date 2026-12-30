import { CHANGELOG } from "./release-note.ts";
import {
  STORE_SHOTS,
  draftIds,
  draftShots,
  noteInput,
  releaseProblems,
  screenshotFiles,
  unmanifestedShots,
} from "./check-copy-release.ts";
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
  expect(draftIds(catalogue, { prefix: "store." })).toEqual(["store.short_description"]);
});

test("draftShots lists screenshots without approved: true", () => {
  expect(draftShots(manifest)).toEqual(STORE_SHOTS.slice(1));
});

test("a screenshot missing from the manifest, or an empty manifest, is unapproved", () => {
  expect(draftShots({})).toEqual(STORE_SHOTS);
  expect(draftShots({ ...allShots, "08_originals": {} })).toEqual(["08_originals"]);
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

test("unmanifestedShots accepts a file the manifest approves by its path", () => {
  const files = ["sevenInchScreenshots/01_album.png", "tenInchScreenshots/01_album.png"];
  const approvals = {
    "sevenInchScreenshots/01_album.png": { approved: true },
    "tenInchScreenshots/01_album.png": { approved: false },
  };
  expect(unmanifestedShots(files, approvals)).toEqual(["tenInchScreenshots/01_album.png"]);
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
    "Store screenshots not approved: 02_direct, 03_you_decide, 04_album, 05_invite, 06_keep, 07_app_lock, 08_originals",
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
  expect(noteInput("", { version: "0.3.0" })).toEqual({
    noteLines: [],
    problem: `No "## 0.3.0" section in ${CHANGELOG}; run bumpy version first.`,
  });
  expect(noteInput("## 0.2.0\n- [user]: Old.\n", { version: "v0.3.0" })).toEqual({
    noteLines: [],
    problem: `No "## 0.3.0" section in ${CHANGELOG}; run bumpy version first.`,
  });
  expect(noteInput("## 0.3.0\n- *(patch)* Tidy.\n", { version: "0.3.0" })).toEqual({
    noteLines: [],
    problem: undefined,
  });
  expect(
    noteInput("## 0.3.0\n- [user]: New.\n## 0.2.0\n- [user]: Old.\n", { version: "0.3.0" })
      .noteLines,
  ).toEqual(["New."]);
});

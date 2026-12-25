import { expect, test } from "vite-plus/test";
import { bumpUserLines, missingUserLines } from "./check-version-user-lines.ts";

function android(text: string) {
  return { name: ".bumpy/a.md", text: `---\n"@justus/android": patch\n---\n\n${text}\n` };
}

const section = `## 1.2.3

- _(patch)_
  [user]: Photos now send offline.
- _(patch)_ Single line without its marker.
`;

test("reads each [user] line of a bump file, prefix stripped", () => {
  expect(bumpUserLines("---\n---\n\n[user]: One.\nDeveloper note.\n[user]: Two.\n")).toEqual([
    "One.",
    "Two.",
  ]);
});

test("a [user] line carried with its marker is not missing", () => {
  expect(missingUserLines([android("[user]: Photos now send offline.")], { section })).toEqual([]);
});

test("a single-line bump whose marker was dropped is missing", () => {
  expect(
    missingUserLines([android("[user]: Single line without its marker.")], { section }),
  ).toEqual(["Single line without its marker."]);
});

test("bumps for another package are ignored", () => {
  const web = { name: ".bumpy/w.md", text: '---\n"@justus/web": patch\n---\n\n[user]: X.\n' };
  expect(missingUserLines([web], { section: "## 1.2.3\n" })).toEqual([]);
});

test("no changelog section for a version with user lines is one problem", () => {
  expect(missingUserLines([android("[user]: X.")], { section: undefined })).toEqual([
    "the version has no changelog section",
  ]);
});

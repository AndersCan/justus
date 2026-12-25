import { versionProblems } from "./check-version-plan.ts";
import { expect, test } from "vite-plus/test";

const android = "apps/android/package.json";
const web = "apps/web/package.json";
const base = { [android]: "1.0.0", [web]: "1.0.0" };

/** The plan releases android 1.0.1 only. */
function problemsOf(head: Record<string, string>): string[] {
  const before: Record<string, string> = base;
  return versionProblems({
    plan: { releases: [{ dir: "apps/android", newVersion: "1.0.1" }] },
    changedFiles: Object.keys(head),
    baseVersion: (file) => before[file],
    headVersion: (file) => ({ ...before, ...head })[file],
  });
}

test("the planned version is right", () => {
  expect(problemsOf({ [android]: "1.0.1" })).toEqual([]);
});

test("another version than the planned one is a problem", () => {
  expect(problemsOf({ [android]: "1.0.5" })).toEqual([
    "apps/android/package.json: PR has 1.0.5, bumpy version gives 1.0.1",
  ]);
});

test("a planned package the PR leaves alone is a problem", () => {
  expect(problemsOf({})).toEqual([
    "apps/android/package.json: PR has 1.0.0, bumpy version gives 1.0.1",
  ]);
});

test("a new version on a package outside the plan is a problem", () => {
  expect(problemsOf({ [android]: "1.0.1", [web]: "9.9.9" })).toEqual([
    "apps/web/package.json: PR has 9.9.9, but bumpy version keeps 1.0.0",
  ]);
});

test("a package outside the plan may change other fields, and a new one may have any version", () => {
  const head = { [android]: "1.0.1", [web]: "1.0.0", "packages/new/package.json": "0.1.0" };
  expect(problemsOf(head)).toEqual([]);
});

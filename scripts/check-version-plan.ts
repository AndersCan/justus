#!/usr/bin/env node
/**
 * Fails when a version PR's package versions are not what `bumpy version` gives on its base: a
 * package in the plan gets the planned version, every other package keeps the version it had.
 * Usage: node scripts/check-version-plan.ts <plan.json> <base-commit> <head-commit>
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** What `bumpy status --json` prints, as far as this check reads it. */
interface Plan {
  releases: { dir: string; newVersion: string }[];
}

interface PlanInput {
  plan: Plan;
  /** Every package.json the PR changes. */
  changedFiles: string[];
  /** The version in a package.json before the PR; undefined when the file or its version is absent. */
  baseVersion: (file: string) => string | undefined;
  /** The same, in the PR. */
  headVersion: (file: string) => string | undefined;
}

/** One line per package.json whose version is not the expected one. */
export function versionProblems(input: PlanInput): string[] {
  const { plan, changedFiles, baseVersion, headVersion } = input;
  const problems: string[] = [];
  const planned = new Set<string>();
  for (const release of plan.releases) {
    const file = `${release.dir}/package.json`;
    planned.add(file);
    const version = headVersion(file);
    if (version === release.newVersion) continue;
    problems.push(`${file}: PR has ${version}, bumpy version gives ${release.newVersion}`);
  }
  for (const file of changedFiles) {
    if (planned.has(file)) continue;
    const before = baseVersion(file);
    const version = headVersion(file);
    // A package the PR adds or removes has no version to keep.
    const isAddedOrRemoved = before === undefined || version === undefined;
    if (isAddedOrRemoved || version === before) continue;
    problems.push(`${file}: PR has ${version}, but bumpy version keeps ${before}`);
  }
  return problems;
}

function unsafeGit(args: string[]): string {
  return execFileSync("git", args, { encoding: "utf8" });
}

interface VersionAtOptions {
  commit: string;
}

function versionAt(file: string, options: VersionAtOptions): string | undefined {
  const { commit } = options;
  const listed = unsafeGit(["ls-tree", "--name-only", commit, "--", file]);
  if (listed === "") return undefined;
  const pkg: { version?: string } = JSON.parse(unsafeGit(["show", `${commit}:${file}`]));
  return pkg.version;
}

function main(): void {
  const [planFile = "", base = "", head = ""] = process.argv.slice(2);
  if (head === "") {
    console.error("usage: check-version-plan.ts <plan.json> <base-commit> <head-commit>");
    process.exit(2);
  }
  const changed = unsafeGit(["diff", "--name-only", base, head, "--", "*package.json"]);
  const problems = versionProblems({
    plan: JSON.parse(readFileSync(planFile, "utf8")),
    changedFiles: changed.split("\n").filter(Boolean),
    baseVersion: (file) => versionAt(file, { commit: base }),
    headVersion: (file) => versionAt(file, { commit: head }),
  });
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) process.exit(1);
  console.log("Every package version is what bumpy version gives.");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();

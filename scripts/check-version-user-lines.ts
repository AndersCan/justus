#!/usr/bin/env node
/**
 * Fails a version PR whose changelog section drops a deleted android bump's `[user]:` line.
 * Usage: check-version-user-lines.ts <base-ref> <head-ref> (base holds the deleted bumps).
 */
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { CHANGELOG, changelogSection, userLines } from "./release-note.ts";

export const ANDROID = "@justus/android";
export const PACKAGE_JSON = "apps/android/package.json";
const BUMP_USER_LINE = /^\[user\]:\s*(.+?)\s*$/gm;
const ANDROID_BUMP = /^"@justus\/android"\s*:/m;

export interface BumpFile {
  name: string;
  text: string;
}

/** The text after each `[user]:` line of a bump file. */
export function bumpUserLines(text: string): string[] {
  return [...text.matchAll(BUMP_USER_LINE)].map((match) => match[1] ?? "");
}

interface MissingUserLinesOptions {
  /** The version's changelog section, or undefined when it has none. */
  section: string | undefined;
}

/** The android bumps' [user] lines that the section lacks with their marker. */
export function missingUserLines(bumps: BumpFile[], options: MissingUserLinesOptions): string[] {
  const { section } = options;
  const android = bumps.filter((bump) => ANDROID_BUMP.test(bump.text));
  const wanted = android.flatMap((bump) => bumpUserLines(bump.text));
  if (wanted.length === 0) return [];
  if (section === undefined) return ["the version has no changelog section"];
  const carried = new Set(userLines(section));
  return wanted.filter((line) => !carried.has(line));
}

function git(args: string[]): string {
  return execFileSync("git", args, { encoding: "utf8" });
}

function main(): void {
  const [base, head] = process.argv.slice(2);
  if (!base || !head) {
    console.error("usage: check-version-user-lines.ts <base-ref> <head-ref>");
    process.exit(2);
  }
  const deleted = git([
    "diff",
    "--name-only",
    "--diff-filter=D",
    `${base}...${head}`,
    "--",
    ".bumpy/",
  ])
    .split("\n")
    .filter((name) => name.endsWith(".md") && !name.endsWith("/README.md"));
  const bumps = deleted.map((name) => ({ name, text: git(["show", `${base}:${name}`]) }));
  const pkg: { version?: unknown } = JSON.parse(git(["show", `${head}:${PACKAGE_JSON}`]));
  if (typeof pkg.version !== "string") {
    console.error(`${PACKAGE_JSON} has no version`);
    process.exit(1);
  }
  const version = pkg.version;
  const changelog = git(["show", `${head}:${CHANGELOG}`]);
  const section = changelogSection(changelog, { version });
  const missing = missingUserLines(bumps, { section });
  if (missing.length === 0) {
    console.log(`ok    every ${ANDROID} [user] line is in the ${version} changelog section`);
    return;
  }
  for (const line of missing)
    console.error(`FAIL  not in the ${version} changelog section with its [user]: marker: ${line}`);
  console.error("Run bumpy version again instead of editing CHANGELOG.md by hand.");
  process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();

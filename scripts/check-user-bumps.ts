#!/usr/bin/env node
/**
 * Fails when a PR's bump files carry a `[user]:` line but no bump names "@justus/android".
 * The phone's release notes come from the android package, so a user-visible change must bump it.
 * Fails when a PR bumps "@justus/web" with no `[user]:` line and no `Not visible: <why>` line.
 * Usage: node scripts/check-user-bumps.ts [base-ref]   (default origin/main)
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const ANDROID = "@justus/android";
const USER_LINE = /^\[user\]:/m;
const ANDROID_BUMP = /^"@justus\/android"\s*:/m;
const WEB_BUMP = /^"@justus\/web"\s*:/m;
const NOT_VISIBLE = /^Not visible:[ \t]*\S/m;

export interface BumpFile {
  name: string;
  text: string;
}

/** Names of bump files with a `[user]:` line, when no bump in `bumps` targets @justus/android. */
export function userBumpGaps(bumps: BumpFile[]): string[] {
  if (bumps.some((b) => ANDROID_BUMP.test(b.text))) return [];
  const gaps: string[] = [];
  for (const b of bumps) {
    if (USER_LINE.test(b.text)) gaps.push(b.name);
  }
  return gaps;
}

/** True when a bump names @justus/web and no bump has a `[user]:` or `Not visible: <why>` line. */
export function webVisibilityGap(bumps: BumpFile[]): boolean {
  if (!bumps.some((b) => WEB_BUMP.test(b.text))) return false;
  return !bumps.some((b) => USER_LINE.test(b.text) || NOT_VISIBLE.test(b.text));
}

/** Bump file names from `git diff --name-only` output, without the README. */
export function bumpNamesIn(diffNames: string): string[] {
  return diffNames
    .split("\n")
    .filter((name) => name.endsWith(".md") && !name.endsWith("/README.md"));
}

function changedBumps(base: string): BumpFile[] {
  const out = execFileSync(
    "git",
    ["diff", "--name-only", "--diff-filter=AM", `${base}...HEAD`, "--", ".bumpy/"],
    { encoding: "utf8" },
  );
  return bumpNamesIn(out).map((name) => ({ name, text: readFileSync(name, "utf8") }));
}

/** Prints the verdict and returns the exit code: 0 when no gap, 1 when there is one. */
export function report(
  gaps: string[],
  log: (line: string) => void,
  err: (line: string) => void,
): number {
  if (gaps.length === 0) {
    log(`ok    no [user] bump without a ${ANDROID} bump`);
    return 0;
  }
  err(`FAIL  ${gaps.join(", ")} has a [user]: line, but no bump in this PR names ${ANDROID}.`);
  err(
    `Add a bump for ${ANDROID} (pnpm bumpy add --packages "${ANDROID}:patch" ...), or drop the [user] line.`,
  );
  return 1;
}

export interface WebReportOptions {
  log: (line: string) => void;
  err: (line: string) => void;
}

/** Prints the web verdict and returns the exit code: 0 when no gap, 1 when there is one. */
export function reportWeb(gap: boolean, options: WebReportOptions): number {
  if (!gap) return 0;
  options.err(
    `FAIL  a bump names @justus/web, but no bump has a [user]: line or a "Not visible: <why>" line.`,
  );
  options.err(
    `Add one: a [user]: line for the phone, or "Not visible: <why>" saying why people will not notice.`,
  );
  return 1;
}

export interface CheckBumpsOptions {
  log: (line: string) => void;
  err: (line: string) => void;
}

/** Runs both checks over the PR's bumps and returns the exit code: 0 when neither has a gap. */
export function checkBumps(bumps: BumpFile[], options: CheckBumpsOptions): number {
  const userCode = report(userBumpGaps(bumps), options.log, options.err);
  const webCode = reportWeb(webVisibilityGap(bumps), options);
  return userCode || webCode;
}

function main(): void {
  const base = process.argv[2] ?? "origin/main";
  process.exitCode = checkBumps(changedBumps(base), { log: console.log, err: console.error });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();

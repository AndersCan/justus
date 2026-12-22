#!/usr/bin/env node
/**
 * Fails when a PR's bump files carry a `[user]:` line but no bump names "@justus/android".
 * The phone's release notes come from the android package, so a user-visible change must bump it.
 * Usage: node scripts/check-user-bumps.ts [base-ref]   (default origin/main)
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const ANDROID = "@justus/android";
const USER_LINE = /^\[user\]:/m;
const ANDROID_BUMP = /^"@justus\/android"\s*:/m;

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

function changedBumps(base: string): BumpFile[] {
  const out = execFileSync(
    "git",
    ["diff", "--name-only", "--diff-filter=AM", `${base}...HEAD`, "--", ".bumpy/"],
    { encoding: "utf8" },
  );
  const bumps: BumpFile[] = [];
  for (const name of out.split("\n")) {
    if (!name.endsWith(".md") || name.endsWith("/README.md")) continue;
    bumps.push({ name, text: readFileSync(name, "utf8") });
  }
  return bumps;
}

function main(): void {
  const base = process.argv[2] ?? "origin/main";
  const gaps = userBumpGaps(changedBumps(base));
  if (gaps.length === 0) {
    console.log(`ok    no [user] bump without a ${ANDROID} bump`);
    return;
  }
  const names = gaps.join(", ");
  console.error(`FAIL  ${names} has a [user]: line, but no bump in this PR names ${ANDROID}.`);
  console.error(
    `Add a bump for ${ANDROID} (pnpm bumpy add --packages "${ANDROID}:patch" ...), or drop the [user] line.`,
  );
  process.exit(1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();

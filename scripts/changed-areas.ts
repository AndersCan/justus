#!/usr/bin/env node
/**
 * Says which slow CI jobs a pull request can affect, as `name=true|false` lines for $GITHUB_OUTPUT.
 * A path no rule names affects every job. ci.yml skips a job only on `false`, so when this fails they all run.
 * Usage: node scripts/changed-areas.ts <base-sha> <head-sha>
 */
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/** The slow jobs of ci.yml; `backend` stands for the backend's unit, search, e2e and Bare jobs. */
export const AREAS = [
  "backend",
  "e2e",
  "peers",
  "viewer",
  "encoder",
  "desktop",
  "android",
] as const;
export type Area = (typeof AREAS)[number];

interface Rule {
  paths: RegExp;
  affects: readonly Area[];
}

const WEB_AREAS: readonly Area[] = ["e2e", "peers", "viewer", "encoder", "desktop"];

/** The first rule that matches a path decides. `verify` always runs, so a path only it reads affects nothing here. */
const RULES: readonly Rule[] = [
  // Texts, listings and flows on a phone; the tests that read them run in verify.
  {
    paths: /^(?:docs|\.bumpy|\.maestro|\.claude|\.vscode|store-listing)\/|^store-listing\.json$/,
    affects: [],
  },
  { paths: /^(?:apps\/[^/]+\/)?[^/]+\.md$/, affects: [] },
  { paths: /^scripts\/.*\.test\.ts$/, affects: [] },

  // The web build reads its version from apps/android/package.json.
  { paths: /(?:^|\/)package\.json$/, affects: AREAS },

  // mac.yml builds iOS. The Android device tests are built only by the `android-video` job.
  { paths: /^apps\/ios\//, affects: [] },
  { paths: /^apps\/android\/(?:fastlane|app\/src\/androidTest)\//, affects: [] },
  { paths: /^apps\/android\//, affects: ["android"] },
  { paths: /^apps\/desktop\//, affects: ["desktop"] },

  // Every host runs the worklet, so the rest of apps/backend has no rule.
  { paths: /^apps\/backend\/(?:test\/|src\/.*\.test\.ts$)/, affects: ["backend"] },

  { paths: /^apps\/web\/src\/(?:.*\.test\.ts$|.*\/__runs__\/)/, affects: [] },
  { paths: /^apps\/web\/src\/copy\/en\.json$/, affects: ["e2e"] },
  // The APK only copies the web build that these jobs test.
  { paths: /^apps\/web\/(?:src|public)\//, affects: WEB_AREAS },

  { paths: /^e2e\/(?:[^/]+\.spec\.ts$|copy-edit\/)/, affects: ["e2e"] },
  { paths: /^e2e\/(?:hub\/|p2p\/.*\.spec\.ts$)/, affects: ["peers"] },
  { paths: /^e2e\/video-viewer\//, affects: ["viewer"] },
  // The desktop and viewer checks make their clips with clips.ts.
  { paths: /^e2e\/video-encoder\/clips\.ts$/, affects: ["encoder", "viewer", "desktop"] },
  { paths: /^e2e\/video-encoder\//, affects: ["encoder"] },
  // The APK's tests play the pages in this folder.
  { paths: /^e2e\/video-in-app\//, affects: ["encoder", "viewer", "desktop", "android"] },
  { paths: /^e2e\//, affects: WEB_AREAS },
];

/** The areas a change to these paths can affect. No paths at all is unexpected, so it affects every area. */
export function areasOf(paths: readonly string[]): Set<Area> {
  if (paths.length === 0) return new Set(AREAS);
  return new Set(
    paths.flatMap((path) => RULES.find((rule) => rule.paths.test(path))?.affects ?? AREAS),
  );
}

/** One `name=true|false` line per area. */
export function outputLines(affected: ReadonlySet<Area>): string {
  let lines = "";
  for (const area of AREAS) {
    const isAffected = affected.has(area);
    lines += `${area}=${isAffected}\n`;
  }
  return lines;
}

function main(): void {
  const [base, head] = process.argv.slice(2);
  // Without renames, a moved file is listed at its old and its new path.
  const out = execFileSync(
    "git",
    ["diff", "--name-only", "--no-renames", "-z", `${base}...${head}`, "--"],
    { encoding: "utf8" },
  );
  const paths = out.split("\0").filter(Boolean);
  const lines = outputLines(areasOf(paths));
  console.error(`${paths.length} changed files\n${lines}`);
  process.stdout.write(lines);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();

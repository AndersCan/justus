#!/usr/bin/env node
/**
 * Fails when the Play versionName a release uploads is not the version bumpy wrote into
 * apps/android/package.json. Usage: check-release-version.ts <version_name> [package.json path, for tests]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ANDROID_PACKAGE = "apps/android/package.json";

interface VersionProblemOptions {
  /** the version in apps/android/package.json */
  packageVersion: string;
}

/** A tag push passes "v0.6.0"; the versionName is "0.6.0". */
export function versionProblem(
  versionName: string,
  options: VersionProblemOptions,
): string | undefined {
  const { packageVersion } = options;
  if (versionName.replace(/^v/, "") === packageVersion) return undefined;
  return `Release version "${versionName}" is not the version in ${ANDROID_PACKAGE} ("${packageVersion}"); release that version, or run bumpy version first.`;
}

function main() {
  const versionName = process.argv[2] ?? "";
  if (!versionName) {
    console.error("usage: check-release-version.ts <version_name> [package.json path]");
    process.exit(2);
  }
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const packageFile = process.argv[3] ?? path.join(root, ANDROID_PACKAGE);
  const packageVersion: string = JSON.parse(fs.readFileSync(packageFile, "utf8")).version;
  const problem = versionProblem(versionName, { packageVersion });
  if (problem) {
    console.error(problem);
    process.exit(1);
  }
  console.log(`Release version gate: ${versionName} matches ${packageVersion}.`);
}

// Compare real paths: node sets import.meta.url to the resolved file, so a symlinked
// argv[1] would otherwise skip main() and pass the gate without checking anything.
if (fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main();

import { readFileSync } from "node:fs";
import { testCommit } from "./config.ts";

const ANDROID_PACKAGE = new URL("../../apps/android/package.json", import.meta.url);

interface BuildVersionOptions {
  /** Short commit of a test build; undefined for a release. */
  commit?: string;
  /** The Android app's package.json: its version is the one people see in the stores. */
  readPackage?: () => string;
}

function unsafeReadPackage(): string {
  return readFileSync(ANDROID_PACKAGE, "utf8");
}

/**
 * The version built into the app. Every test build of a version has the same store version, so its
 * commit is added ("2.0.0+a3c89ba"): an error report names the build, and what the app keeps for one
 * version (a photo it could not convert) is tried again by the next build.
 */
export function buildVersion(options: BuildVersionOptions = {}): string {
  const { commit = testCommit, readPackage = unsafeReadPackage } = options;
  const { version }: { version: string } = JSON.parse(readPackage());
  return commit === undefined ? version : `${version}+${commit}`;
}

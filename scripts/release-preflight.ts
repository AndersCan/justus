#!/usr/bin/env node
/**
 * Checks that the Android version in apps/android/package.json can be released to both stores:
 * x.y.z, a section in apps/android/CHANGELOG.md, a tag v<version> that is absent or on this commit,
 * and higher than the live App Store version. Writes `version=` to $GITHUB_OUTPUT on success.
 * Usage: release-preflight.ts   (env: GITHUB_SHA, GITHUB_OUTPUT; both optional locally)
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CHANGELOG, changelogSection } from "./release-note.ts";

export const APP_STORE_ID = "6849627255";
export const LOOKUP_URL = `https://itunes.apple.com/lookup?id=${APP_STORE_ID}`;
export const PACKAGE_JSON = "apps/android/package.json";

export type FetchText = (url: string) => Promise<string>;

export interface PreflightInput {
  packageJson: string;
  changelog: string;
  /** Commit the existing tag v<version> points at, or undefined when there is no such tag. */
  tagCommit: string | undefined;
  /** The commit being released. */
  commit: string;
  /** Version the App Store serves now, e.g. "1.0". */
  liveVersion: string;
}

export type PreflightResult = { ok: true; version: string } | { ok: false; errors: string[] };

/** Returns the parts of a strict x.y.z version, or undefined for anything else. */
export function parseVersion(text: string): number[] | undefined {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(text);
  return match ? match.slice(1).map(Number) : undefined;
}

/** Compares dotted versions part by part; a missing part counts as 0. Negative when a < b. */
export function compareVersions(a: number[], b: number[]): number {
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/**
 * Reads the version field of a package.json. Returns undefined when the text is not JSON,
 * and "" when there is no string version field.
 */
export function packageVersion(text: string): string | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof parsed !== "object" || parsed === null || !("version" in parsed)) return "";
  return typeof parsed.version === "string" ? parsed.version : "";
}

/** Reads the live version from an iTunes lookup response. Throws when it is missing or not dotted numbers. */
export function liveVersionFromLookup(body: string): string {
  const parsed: unknown = JSON.parse(body);
  const results =
    typeof parsed === "object" && parsed !== null && "results" in parsed
      ? parsed.results
      : undefined;
  const first: unknown = Array.isArray(results) ? results[0] : undefined;
  const version =
    typeof first === "object" && first !== null && "version" in first ? first.version : undefined;
  if (typeof version !== "string" || !/^\d+(\.\d+)*$/.test(version)) {
    throw new Error(`App Store lookup gave no usable version: ${JSON.stringify(version)}`);
  }
  return version;
}

/** Fetches the live App Store version. Any failure throws, so the preflight fails too. */
export async function fetchLiveVersion(fetchText: FetchText): Promise<string> {
  return liveVersionFromLookup(await fetchText(LOOKUP_URL));
}

/** Returns the commit a tag points at from `git ls-remote --tags` output, peeling annotated tags. */
export function tagCommitFromLsRemote(output: string, tag: string): string | undefined {
  let direct: string | undefined;
  let peeled: string | undefined;
  for (const line of output.split("\n")) {
    const [sha, ref] = line.trim().split(/\s+/);
    if (ref === `refs/tags/${tag}^{}`) peeled = sha;
    else if (ref === `refs/tags/${tag}`) direct = sha;
  }
  return peeled ?? direct;
}

/** Checks every release rule and collects all failures, so one run shows them all. */
export function preflight(input: PreflightInput): PreflightResult {
  const errors: string[] = [];
  const readVersion = packageVersion(input.packageJson);
  if (readVersion === undefined) errors.push(`${PACKAGE_JSON} is not valid JSON`);
  const version = readVersion ?? "";
  const parts = parseVersion(version);
  if (!parts) {
    errors.push(`${PACKAGE_JSON} version "${version}" is not x.y.z`);
    return { ok: false, errors };
  }

  if (changelogSection(input.changelog, { version }) === undefined) {
    errors.push(`${CHANGELOG} has no "## ${version}" section; run bumpy version first`);
  }

  const tag = `v${version}`;
  if (input.tagCommit !== undefined && input.tagCommit !== input.commit) {
    errors.push(
      `tag ${tag} points at ${input.tagCommit}, not ${input.commit}; bump the version instead`,
    );
  }

  const live = input.liveVersion.split(".").map(Number);
  if (compareVersions(parts, live) <= 0) {
    errors.push(
      `version ${version} is not higher than the live App Store version ${input.liveVersion}; ` +
        "Apple would reject it after Android shipped",
    );
  }

  return errors.length === 0 ? { ok: true, version } : { ok: false, errors };
}

async function main(): Promise<void> {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const commit =
    process.env.GITHUB_SHA ??
    execFileSync("git", ["rev-parse", "HEAD"], { cwd: root }).toString().trim();
  const readOptional = (file: string): string =>
    fs.existsSync(path.join(root, file)) ? fs.readFileSync(path.join(root, file), "utf8") : "";

  const packageJson = readOptional(PACKAGE_JSON);
  const version = packageVersion(packageJson) ?? "";

  const lsRemote = execFileSync("git", ["ls-remote", "--tags", "origin"], { cwd: root }).toString();
  const fetchText: FetchText = async (url) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status} from ${url}`);
    return response.text();
  };

  let liveVersion: string;
  try {
    liveVersion = await fetchLiveVersion(fetchText);
  } catch (error) {
    console.error(
      `release-preflight: FAILED\n- cannot read the live App Store version: ${(error as Error).message}`,
    );
    process.exit(1);
  }

  const result = preflight({
    packageJson,
    changelog: readOptional(CHANGELOG),
    tagCommit: tagCommitFromLsRemote(lsRemote, `v${version}`),
    commit,
    liveVersion,
  });

  if (!result.ok) {
    console.error(`release-preflight: FAILED\n${result.errors.map((e) => `- ${e}`).join("\n")}`);
    process.exit(1);
  }

  if (process.env.GITHUB_OUTPUT)
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `version=${result.version}\n`);
  console.log(`release-preflight: ok, version ${result.version} (live App Store ${liveVersion})`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();

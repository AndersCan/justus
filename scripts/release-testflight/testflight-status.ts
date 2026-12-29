#!/usr/bin/env node
/**
 * Writes passed and build_number for the newest `mac/testflight` status of this commit, to $GITHUB_OUTPUT.
 * Any doubt (a read error, bad data, no match) writes passed=false and exits 0.
 * Usage: testflight-status.ts   (env: REPO, SHA, OWNER, VERSION, TEST_BUILD, GH_TOKEN, GITHUB_OUTPUT)
 */
import { spawnSync } from "node:child_process";
import type { SpawnSyncReturns } from "node:child_process";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { left, right } from "../screens/either.ts";
import type { Either } from "../screens/either.ts";
import { readConfig } from "./config.ts";
import type { ReleaseConfig } from "./config.ts";
import { parseStatuses } from "./parse-statuses.ts";
import { testflightPassed } from "./testflight.ts";

export interface Outcome {
  passed: boolean;
  buildNumber: string;
  /** Why the check gave up, or "" when it did not. */
  warning: string;
}

export interface GhRun {
  error: string | undefined;
  status: number | undefined;
  stdout: string;
  stderr: string;
}

export interface ReadOptions {
  repo: string;
  sha: string;
}

export type ReadStatuses = (options: ReadOptions) => Either<string, string>;

const NOT_PASSED: Outcome = { passed: false, buildNumber: "", warning: "" };

/** The `gh` result, from what spawnSync returned. */
function toGhRun(run: SpawnSyncReturns<string>): GhRun {
  return {
    error: run.error?.message,
    status: run.status ?? undefined,
    stdout: run.stdout,
    stderr: run.stderr,
  };
}

function unsafeRunGh(args: string[]): GhRun {
  return toGhRun(spawnSync("gh", args, { encoding: "utf8" }));
}

/** Reads the statuses with `gh`. The API lists the newest first, so the first page holds the newest. */
export function readStatusesWith(run: (args: string[]) => GhRun = unsafeRunGh): ReadStatuses {
  return (options) => {
    const endpoint = `repos/${options.repo}/commits/${options.sha}/statuses?per_page=100`;
    const result = run(["api", endpoint]);
    if (result.error !== undefined) return left(result.error);
    if (result.status !== 0) {
      const status = String(result.status);
      const stderr = result.stderr.trim();
      return left(`gh api exited ${status}: ${stderr}`);
    }
    return right(result.stdout);
  };
}

/** Runs the whole check. Every failure becomes passed=false with a warning. */
export function outcomeFor(
  config: Either<string, ReleaseConfig>,
  readStatuses: ReadStatuses = readStatusesWith(),
): Outcome {
  if (!config.ok) return { ...NOT_PASSED, warning: config.error };
  const text = readStatuses({ repo: config.value.repo, sha: config.value.sha });
  if (!text.ok) return { ...NOT_PASSED, warning: text.error };
  const statuses = parseStatuses(text.value);
  if (!statuses.ok) return { ...NOT_PASSED, warning: statuses.error };
  const answer = testflightPassed(statuses.value, {
    owner: config.value.owner,
    version: config.value.version,
    testBuild: config.value.testBuild,
  });
  return { ...answer, warning: "" };
}

function main(): void {
  const config = readConfig();
  const outcome = outcomeFor(config);
  if (outcome.warning !== "") console.log(`::warning::${outcome.warning}`);
  const passed = String(outcome.passed);
  console.log(`release-testflight: passed=${passed} build_number=${outcome.buildNumber}`);
  if (config.ok && config.value.output !== undefined) {
    const lines = `passed=${passed}\nbuild_number=${outcome.buildNumber}\n`;
    fs.appendFileSync(config.value.output, lines);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();

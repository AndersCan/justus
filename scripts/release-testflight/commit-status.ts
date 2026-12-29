#!/usr/bin/env node
/**
 * Writes passed and build_number for one commit status context on this commit to $GITHUB_OUTPUT.
 * With WAIT_FOR_STATUSES it reads every 30 seconds for up to 90 minutes; otherwise it reads once.
 * Any doubt writes passed=false and exits 0.
 * Usage: commit-status.ts   (env: CONTEXT, REPO, SHA, OWNER, VERSION, TEST_BUILD, WAIT_FOR_STATUSES, GH_TOKEN, GITHUB_OUTPUT)
 */
import { spawnSync } from "node:child_process";
import type { SpawnSyncReturns } from "node:child_process";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { left, right } from "../screens/either.ts";
import type { Either } from "../screens/either.ts";
import { readConfig, SIMULATOR_CONTEXT } from "./config.ts";
import type { ReleaseConfig, StatusContext } from "./config.ts";
import { parseStatuses } from "./parse-statuses.ts";
import type { CommitStatus } from "./parse-statuses.ts";
import { TESTFLIGHT_CONTEXT, testflightPassed } from "./testflight.ts";

export const WAIT_MS = 90 * 60 * 1000;
export const POLL_MS = 30 * 1000;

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

/** What to accept: a status context, read for this owner, version and test marker. */
export interface Check {
  context: StatusContext;
  owner: string;
  version: string;
  testBuild: boolean;
}

export interface Clock {
  now: () => number;
  sleep: (ms: number) => Promise<void>;
}

export type Verdict =
  | { kind: "passed"; buildNumber: string }
  | { kind: "failed"; reason: string }
  | { kind: "waiting"; reason: string };

export interface CheckOptions {
  check: Check;
  wait: boolean;
  read: () => Either<string, string>;
  clock: Clock;
  log: (line: string) => void;
}

interface NewestOptions {
  statuses: CommitStatus[];
  context: string;
}

interface AcceptedOptions {
  statuses: CommitStatus[];
  check: Check;
}

interface VerdictOptions {
  statuses: CommitStatus[];
  check: Check;
  startedAt: number;
}

interface OwnerOptions {
  status: CommitStatus;
  owner: string;
}

const FAILED_STATES = ["failure", "error"];

function isNever(value: never): never {
  throw new Error(`unexpected value: ${String(value)}`);
}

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

/** The newest status of one context by creation time, or undefined when there is none. */
export function newestOf(options: NewestOptions): CommitStatus | undefined {
  let newest: CommitStatus | undefined;
  for (const status of options.statuses) {
    if (status.context !== options.context) continue;
    if (newest === undefined || status.createdAt > newest.createdAt) newest = status;
  }
  return newest;
}

function isOwner(options: OwnerOptions): boolean {
  const { status, owner } = options;
  return status.login !== "" && status.login.toLowerCase() === owner.toLowerCase();
}

/** Today's rule. A testflight status needs its version and test marker; a simulator status needs only success. */
export function acceptedBy(options: AcceptedOptions): { passed: boolean; buildNumber: string } {
  const { statuses, check } = options;
  switch (check.context) {
    case TESTFLIGHT_CONTEXT:
      return testflightPassed(statuses, {
        owner: check.owner,
        version: check.version,
        testBuild: check.testBuild,
      });
    case SIMULATOR_CONTEXT: {
      const newest = newestOf({ statuses, context: check.context });
      const passed =
        newest !== undefined &&
        newest.state === "success" &&
        isOwner({ status: newest, owner: check.owner });
      return { passed, buildNumber: "" };
    }
    default:
      return isNever(check.context);
  }
}

/** One read's verdict. Only a newer failure by the owner ends the wait early. */
export function verdictFor(options: VerdictOptions): Verdict {
  const { statuses, check, startedAt } = options;
  const answer = acceptedBy({ statuses, check });
  if (answer.passed) return { kind: "passed", buildNumber: answer.buildNumber };
  const newest = newestOf({ statuses, context: check.context });
  if (newest === undefined) return { kind: "waiting", reason: "no status yet" };
  const owned = isOwner({ status: newest, owner: check.owner });
  const failedSinceStart = FAILED_STATES.includes(newest.state) && newest.createdAt > startedAt;
  if (failedSinceStart && owned) {
    return { kind: "failed", reason: `newest ${check.context} status is ${newest.state}` };
  }
  const author = newest.login === "" ? "nobody" : newest.login;
  return {
    kind: "waiting",
    reason: `newest ${check.context} status is ${newest.state} by ${author}`,
  };
}

function readParsed(options: CheckOptions): Either<string, CommitStatus[]> {
  const text = options.read();
  if (!text.ok) return left(text.error);
  return parseStatuses(text.value);
}

/** Reads once, or until the verdict is final when `wait` is set. Logs one line per change of state. */
export async function checkStatus(options: CheckOptions): Promise<Outcome> {
  const { check, clock, log } = options;
  if (!options.wait) {
    const statuses = readParsed(options);
    if (!statuses.ok) return { passed: false, buildNumber: "", warning: statuses.error };
    return { ...acceptedBy({ statuses: statuses.value, check }), warning: "" };
  }

  const startedAt = clock.now();
  const deadline = startedAt + WAIT_MS;
  let last = "";
  for (;;) {
    const statuses = readParsed(options);
    const verdict: Verdict = statuses.ok
      ? verdictFor({ statuses: statuses.value, check, startedAt })
      : { kind: "waiting", reason: `could not read the statuses: ${statuses.error}` };
    switch (verdict.kind) {
      case "passed":
        log(`${check.context}: passed`);
        return { passed: true, buildNumber: verdict.buildNumber, warning: "" };
      case "failed":
        log(`${check.context}: ${verdict.reason}, not waiting`);
        return { passed: false, buildNumber: "", warning: verdict.reason };
      case "waiting":
        if (verdict.reason !== last) {
          log(`${check.context}: waiting, ${verdict.reason}`);
          last = verdict.reason;
        }
        break;
      default:
        return isNever(verdict);
    }
    const remaining = deadline - clock.now();
    if (remaining <= 0) {
      const warning = `no passing ${check.context} status within 90 minutes; last seen: ${last}`;
      return { passed: false, buildNumber: "", warning };
    }
    await clock.sleep(Math.min(POLL_MS, remaining));
  }
}

export function checkOf(config: ReleaseConfig): Check {
  return {
    context: config.context,
    owner: config.owner,
    version: config.version,
    testBuild: config.testBuild,
  };
}

const realClock: Clock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

async function main(): Promise<void> {
  const config = readConfig();
  let outcome: Outcome = { passed: false, buildNumber: "", warning: "" };
  if (!config.ok) {
    outcome = { ...outcome, warning: config.error };
  } else {
    const current: ReleaseConfig = config.value;
    outcome = await checkStatus({
      check: checkOf(current),
      wait: current.wait,
      read: () => readStatusesWith()({ repo: current.repo, sha: current.sha }),
      clock: realClock,
      log: (line) => console.log(line),
    });
  }
  if (outcome.warning !== "") console.log(`::warning::${outcome.warning}`);
  const passed = String(outcome.passed);
  console.log(`commit-status: passed=${passed} build_number=${outcome.buildNumber}`);
  if (config.ok && config.value.output !== undefined) {
    const lines = `passed=${passed}\nbuild_number=${outcome.buildNumber}\n`;
    fs.appendFileSync(config.value.output, lines);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();

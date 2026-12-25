#!/usr/bin/env node
/**
 * Runs the jobs of a run again that GitHub dropped for want of a free runner. `follow-run.ts` decides.
 * Usage: rerun-without-runner.ts <owner/repo> <run id>   (`gh` needs GH_TOKEN with actions: write)
 */
import { execFileSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { followRun } from "./follow-run.ts";
import { createGitHubRun } from "./github-run.ts";

const POLL_MS = 60_000;

function unsafeCallGitHub(args: string[]): string {
  return execFileSync("gh", ["api", ...args], { encoding: "utf8" });
}

function printLine(line: string): void {
  console.log(`rerun-without-runner: ${line}`);
}

async function main(): Promise<void> {
  const [repo = "", runId = ""] = process.argv.slice(2);
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !/^\d+$/.test(runId)) {
    console.error("usage: rerun-without-runner.ts <owner/repo> <run id>");
    process.exit(1);
  }
  const run = createGitHubRun({ repo, runId, callGitHub: unsafeCallGitHub, log: printLine });
  await followRun({ ...run, wait: () => sleep(POLL_MS), log: printLine });
}

await main();

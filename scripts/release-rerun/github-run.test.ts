import { createGitHubRun } from "./github-run.ts";
import { expect, test } from "vite-plus/test";

function runThatPrints(output: string) {
  return createGitHubRun({
    repo: "acme/app",
    runId: "7",
    callGitHub: () => output,
    log: () => {},
  });
}

test("readRun reads the state, the outcome and the attempt", () => {
  expect(runThatPrints("completed failure 2\n").readRun()).toEqual({
    status: "completed",
    conclusion: "failure",
    attempt: 2,
  });
});

test("a failed look at the run counts as still going", () => {
  const lines: string[] = [];
  const run = createGitHubRun({
    repo: "acme/app",
    runId: "7",
    callGitHub: () => {
      throw new Error("HTTP 502");
    },
    log: (line) => {
      lines.push(line);
    },
  });
  expect(run.readRun().status).toBe("unknown");
  expect(lines).toEqual(["GitHub did not answer; looking again later"]);
});

test("readJobs keeps the spaces in a job's name", () => {
  expect(runThatPrints("11 cancelled ios / testflight\n12 skipped tag\n").readJobs()).toEqual([
    { id: "11", conclusion: "cancelled", name: "ios / testflight" },
    { id: "12", conclusion: "skipped", name: "tag" },
  ]);
});

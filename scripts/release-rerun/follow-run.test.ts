import { followRun, type Job, judge, MAX_ATTEMPTS, type Run } from "./follow-run.ts";
import { expect, test } from "vite-plus/test";

// GitHub's own words, from release runs 51784400325 and 51771920395.
const noRunner = "The job was not acquired by Runner of type hosted even after multiple attempts";
const byHand = "The run was canceled by @somebody.";
const starved = { name: "ios / testflight", messages: [noRunner] };
const failedRun: Run = { status: "completed", conclusion: "failure", attempt: 1 };

test("a run whose only fault is a missing runner is run again", () => {
  expect(judge(failedRun, { failed: [starved] })).toEqual({
    shouldRerun: true,
    reason: "no runner for: ios / testflight",
  });
});

test("a run somebody cancelled stays cancelled, also when a job had found no runner", () => {
  const stopped = { name: "mac / ios", messages: [byHand] };
  const run = { ...failedRun, conclusion: "cancelled" };
  expect(judge(run, { failed: [starved, stopped] })).toEqual({
    shouldRerun: false,
    reason: "somebody cancelled the run",
  });
});

test("a real failure is not run again, also next to a missing runner", () => {
  const broken = { name: "android / bundle", messages: ["Process completed with exit code 1."] };
  expect(judge(failedRun, { failed: [starved, broken] })).toEqual({
    shouldRerun: false,
    reason: "a real failure: android / bundle",
  });
});

test("a failed job GitHub wrote nothing on counts as a real failure", () => {
  expect(judge(failedRun, { failed: [{ name: "tag", messages: [] }] })).toEqual({
    shouldRerun: false,
    reason: "a real failure: tag",
  });
});

test("it gives up at the last attempt", () => {
  const run = { ...failedRun, attempt: MAX_ATTEMPTS };
  expect(judge(run, { failed: [starved] })).toEqual({
    shouldRerun: false,
    reason: `no runner after ${MAX_ATTEMPTS} attempts: ios / testflight`,
  });
});

test("it asks once per attempt, waits for the re-run to end, and stops when it passes", async () => {
  const passed: Run = { status: "completed", conclusion: "success", attempt: 2 };
  // The second look comes before GitHub shows the new attempt.
  const looks = [
    failedRun,
    failedRun,
    { status: "in_progress", conclusion: "none", attempt: 2 },
    passed,
  ];
  const firstJobs: Job[] = [
    { id: "1", name: "android / bundle", conclusion: "success" },
    { id: "2", name: "ios / testflight", conclusion: "cancelled" },
    { id: "3", name: "tag", conclusion: "skipped" },
  ];
  const calls: string[] = [];
  await followRun({
    readRun: () => looks.shift() ?? passed,
    readJobs: () => (calls.includes("rerun") ? [] : firstJobs),
    readMessages: (jobId) => {
      calls.push(`messages of ${jobId}`);
      return [noRunner];
    },
    rerunFailedJobs: () => {
      calls.push("rerun");
    },
    wait: () => {
      calls.push("wait");
      return Promise.resolve();
    },
    log: (line) => {
      calls.push(line);
    },
  });
  expect(calls).toEqual([
    "messages of 2",
    "attempt 1: no runner for: ios / testflight",
    "rerun",
    "wait",
    "wait",
    "attempt 2: the run passed",
  ]);
});

test("a call GitHub does not answer only means looking again later", async () => {
  const passed: Run = { status: "completed", conclusion: "success", attempt: 2 };
  const job: Job = { id: "2", name: "ios / testflight", conclusion: "cancelled" };
  const calls: string[] = [];
  /** Fails the first time it is asked for each name. */
  function answer<T>(name: string, value: T): T {
    const isFirst = !calls.includes(name);
    calls.push(name);
    if (isFirst) throw new Error("HTTP 502");
    return value;
  }
  const verdict = await followRun({
    readRun: () => (calls.filter((call) => call === "rerun").length > 1 ? passed : failedRun),
    readJobs: () => answer("jobs", [job]),
    readMessages: () => answer("messages", [noRunner]),
    rerunFailedJobs: () => answer("rerun", undefined),
    wait: () => {
      calls.push("wait");
      return Promise.resolve();
    },
    log: () => {},
  });
  expect(verdict.reason).toBe("the run passed");
  expect(calls).toEqual([
    "jobs",
    "wait",
    "jobs",
    "messages",
    "wait",
    "jobs",
    "messages",
    "rerun",
    "wait",
    "jobs",
    "messages",
    "rerun",
    "jobs",
    "messages",
  ]);
});

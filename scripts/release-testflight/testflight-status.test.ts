import { expect, test } from "vite-plus/test";
import { left, right } from "../screens/either.ts";
import { readConfig } from "./config.ts";
import type { GhRun } from "./testflight-status.ts";
import { outcomeFor, readStatusesWith } from "./testflight-status.ts";

const env = {
  REPO: "AndersCan/justus",
  SHA: "a3c89ba0000000000000000000000000000000ff",
  OWNER: "AndersCan",
  VERSION: "2.0.0",
};

const passedStatus = JSON.stringify([
  {
    context: "mac/testflight",
    state: "success",
    created_at: "2026-12-28T10:00:00Z",
    description: "build 12 version 2.0.0",
    creator: { login: "AndersCan" },
  },
]);

function ghResult(overrides: Partial<GhRun>): GhRun {
  return { error: undefined, status: 0, stdout: passedStatus, stderr: "", ...overrides };
}

test("a passed status gives passed and its build number", () => {
  const outcome = outcomeFor(readConfig(env), () => right(passedStatus));
  expect(outcome).toEqual({ passed: true, buildNumber: "12", warning: "" });
});

test("bad JSON gives passed=false and a warning, without a throw", () => {
  const outcome = outcomeFor(readConfig(env), () => right("<html>"));
  expect(outcome).toEqual({
    passed: false,
    buildNumber: "",
    warning: "the statuses response is not JSON",
  });
});

test("a gh that cannot start gives passed=false, without a throw", () => {
  function run(): GhRun {
    return ghResult({ error: "spawn gh ENOENT", status: undefined });
  }
  const outcome = outcomeFor(readConfig(env), readStatusesWith(run));
  expect(outcome).toEqual({ passed: false, buildNumber: "", warning: "spawn gh ENOENT" });
});

test("a gh that exits non-zero gives passed=false with its stderr, without a throw", () => {
  function run(): GhRun {
    return ghResult({ status: 1, stdout: "", stderr: " HTTP 404 \n" });
  }
  const outcome = outcomeFor(readConfig(env), readStatusesWith(run));
  expect(outcome).toEqual({
    passed: false,
    buildNumber: "",
    warning: "gh api exited 1: HTTP 404",
  });
});

test("missing environment gives passed=false and never reads the statuses", () => {
  let read = false;
  function readStatuses() {
    read = true;
    return right(passedStatus);
  }
  const outcome = outcomeFor(readConfig({ REPO: "AndersCan/justus" }), readStatuses);
  expect(outcome).toEqual({
    passed: false,
    buildNumber: "",
    warning: "not set: SHA, OWNER, VERSION",
  });
  expect(read).toBe(false);
});

test("a read error from the reader itself gives passed=false", () => {
  const outcome = outcomeFor(readConfig(env), () => left("boom"));
  expect(outcome).toEqual({ passed: false, buildNumber: "", warning: "boom" });
});

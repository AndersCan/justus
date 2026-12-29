import { expect, test } from "vite-plus/test";
import type { CommitStatus } from "./parse-statuses.ts";
import { testflightPassed } from "./testflight.ts";
import type { TestflightQuery } from "./testflight.ts";

const query: TestflightQuery = { owner: "AndersCan", version: "2.0.0", testBuild: false };
const NOT_PASSED = { passed: false, buildNumber: "" };
const PASSED_12 = { passed: true, buildNumber: "12" };

function status(overrides: Partial<CommitStatus> = {}): CommitStatus {
  return {
    context: "mac/testflight",
    state: "success",
    createdAt: 1,
    description: "build 12 version 2.0.0",
    login: "AndersCan",
    ...overrides,
  };
}

test("a passed status gives its build number", () => {
  expect(testflightPassed([status()], query)).toEqual(PASSED_12);
});

test("the newest status by creation time wins, not its place in the list", () => {
  const older = status({ createdAt: 1, description: "build 11 version 2.0.0" });
  const newer = status({ createdAt: 2 });
  expect(testflightPassed([older, newer], query)).toEqual(PASSED_12);
  expect(testflightPassed([newer, older], query)).toEqual(PASSED_12);
});

test("a newer failure hides an older success", () => {
  const success = status({ createdAt: 1 });
  const failure = status({ createdAt: 2, state: "failure" });
  expect(testflightPassed([success, failure], query)).toEqual(NOT_PASSED);
});

test("statuses of other contexts are ignored", () => {
  const testflight = status({ createdAt: 1 });
  const simulator = status({ context: "mac/simulator", createdAt: 2, state: "failure" });
  expect(testflightPassed([testflight, simulator], query)).toEqual(PASSED_12);
});

test("with no status of this context, nothing passes", () => {
  const simulator = status({ context: "mac/simulator" });
  expect(testflightPassed([simulator], query)).toEqual(NOT_PASSED);
});

test("a pending status does not pass", () => {
  expect(testflightPassed([status({ state: "pending" })], query)).toEqual(NOT_PASSED);
});

test("the creator must be the owner, ignoring case", () => {
  expect(testflightPassed([status({ login: "andersCAN" })], query)).toEqual(PASSED_12);
  expect(testflightPassed([status({ login: "someone-else" })], query)).toEqual(NOT_PASSED);
});

test("a status with no creator does not pass", () => {
  expect(testflightPassed([status({ login: "" })], query)).toEqual(NOT_PASSED);
});

test("the description must match the whole pattern", () => {
  const trailing = status({ description: "build 12 version 2.0.0 done" });
  const leading = status({ description: "xbuild 12 version 2.0.0" });
  expect(testflightPassed([trailing], query)).toEqual(NOT_PASSED);
  expect(testflightPassed([leading], query)).toEqual(NOT_PASSED);
});

test("a status for another version does not pass", () => {
  const other = status({ description: "build 12 version 2.0.1" });
  expect(testflightPassed([other], query)).toEqual(NOT_PASSED);
});

test("a test build status does not pass for a release", () => {
  const testBuild = status({ description: "build 12 version 2.0.0 test" });
  expect(testflightPassed([testBuild], query)).toEqual(NOT_PASSED);
});

test("a release status does not pass for a test build", () => {
  const testQuery: TestflightQuery = { ...query, testBuild: true };
  expect(testflightPassed([status()], testQuery)).toEqual(NOT_PASSED);
});

test("a test build status passes for a test build", () => {
  const testQuery: TestflightQuery = { ...query, testBuild: true };
  const testBuild = status({ description: "build 12 version 2.0.0 test" });
  expect(testflightPassed([testBuild], testQuery)).toEqual(PASSED_12);
});

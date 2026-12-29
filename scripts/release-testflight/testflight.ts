import type { CommitStatus } from "./parse-statuses.ts";

export const TESTFLIGHT_CONTEXT = "mac/testflight";
const DESCRIPTION = /^build ([0-9]+) version ([0-9]+\.[0-9]+\.[0-9]+)( test)?$/;

export interface TestflightQuery {
  owner: string;
  /** The release version from preflight. */
  version: string;
  testBuild: boolean;
}

export interface TestflightAnswer {
  passed: boolean;
  buildNumber: string;
}

const NOT_PASSED: TestflightAnswer = { passed: false, buildNumber: "" };

/** The newest `mac/testflight` status by creation time, or undefined when there is none. */
export function newestTestflight(statuses: CommitStatus[]): CommitStatus | undefined {
  let newest: CommitStatus | undefined;
  for (const status of statuses) {
    if (status.context !== TESTFLIGHT_CONTEXT) continue;
    if (newest === undefined || status.createdAt > newest.createdAt) newest = status;
  }
  return newest;
}

/** Accepts only the newest status, when it is a success from the owner for this version and test marker. */
export function testflightPassed(
  statuses: CommitStatus[],
  query: TestflightQuery,
): TestflightAnswer {
  const newest = newestTestflight(statuses);
  if (newest === undefined || newest.state !== "success") return NOT_PASSED;
  if (newest.login === "" || newest.login.toLowerCase() !== query.owner.toLowerCase()) {
    return NOT_PASSED;
  }
  const match = DESCRIPTION.exec(newest.description);
  if (!match) return NOT_PASSED;
  const [, buildNumber = "", version = "", marker = ""] = match;
  if (version !== query.version) return NOT_PASSED;
  if ((marker !== "") !== query.testBuild) return NOT_PASSED;
  return { passed: true, buildNumber };
}

import { left, right } from "../screens/either.ts";
import type { Either } from "../screens/either.ts";
import { TESTFLIGHT_CONTEXT } from "./testflight.ts";

export const SIMULATOR_CONTEXT = "mac/simulator";

/** The commit status contexts this script reads. */
export type StatusContext = typeof SIMULATOR_CONTEXT | typeof TESTFLIGHT_CONTEXT;

export interface ReleaseConfig {
  /** The commit status context to read: `mac/simulator` or `mac/testflight`. */
  context: StatusContext;
  repo: string;
  sha: string;
  owner: string;
  version: string;
  testBuild: boolean;
  /** WAIT_FOR_STATUSES: keep reading until the status passes, fails, or 90 minutes are over. */
  wait: boolean;
  /** $GITHUB_OUTPUT, when the run has one. */
  output: string | undefined;
}

const REQUIRED = ["REPO", "SHA", "OWNER", "VERSION"] as const;
const REQUIRED_FOR_SIMULATOR = ["REPO", "SHA", "OWNER"] as const;

type Env = Readonly<Record<string, string | undefined>>;

/** Reads the workflow's environment. A missing value is a `left`, so the check reports passed=false. */
export function readConfig(env: Env = process.env): Either<string, ReleaseConfig> {
  const context = env.CONTEXT || TESTFLIGHT_CONTEXT;
  if (context !== TESTFLIGHT_CONTEXT && context !== SIMULATOR_CONTEXT) {
    return left(`unknown status context: ${context}`);
  }
  const required = context === TESTFLIGHT_CONTEXT ? REQUIRED : REQUIRED_FOR_SIMULATOR;
  const missing = required.filter((name) => !env[name]);
  const names = missing.join(", ");
  if (missing.length > 0) return left(`not set: ${names}`);
  return right({
    context,
    repo: env.REPO ?? "",
    sha: env.SHA ?? "",
    owner: env.OWNER ?? "",
    version: env.VERSION ?? "",
    testBuild: env.TEST_BUILD === "true",
    wait: env.WAIT_FOR_STATUSES === "true",
    output: env.GITHUB_OUTPUT,
  });
}

import { left, right } from "../screens/either.ts";
import type { Either } from "../screens/either.ts";

export interface ReleaseConfig {
  repo: string;
  sha: string;
  owner: string;
  version: string;
  testBuild: boolean;
  /** $GITHUB_OUTPUT, when the run has one. */
  output: string | undefined;
}

const REQUIRED = ["REPO", "SHA", "OWNER", "VERSION"] as const;

type Env = Readonly<Record<string, string | undefined>>;

/** Reads the workflow's environment. A missing value is a `left`, so the check reports passed=false. */
export function readConfig(env: Env = process.env): Either<string, ReleaseConfig> {
  const missing = REQUIRED.filter((name) => !env[name]);
  const names = missing.join(", ");
  if (missing.length > 0) return left(`not set: ${names}`);
  return right({
    repo: env.REPO ?? "",
    sha: env.SHA ?? "",
    owner: env.OWNER ?? "",
    version: env.VERSION ?? "",
    testBuild: env.TEST_BUILD === "true",
    output: env.GITHUB_OUTPUT,
  });
}

/** The value of JUSTUS_TEST_COMMIT: the short commit of a test build, or undefined for a release. */
export function parseTestCommit(value = ""): string | undefined {
  if (value === "") return undefined;
  if (/^[0-9a-f]{7,40}$/.test(value)) return value;
  throw new Error(`JUSTUS_TEST_COMMIT must be a commit hash, got ${JSON.stringify(value)}`);
}

/** Set by the release workflows, for a test build only. */
export const testCommit = parseTestCommit(process.env.JUSTUS_TEST_COMMIT);

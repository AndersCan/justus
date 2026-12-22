import {
  compareVersions,
  fetchLiveVersion,
  liveVersionFromLookup,
  packageVersion,
  parseVersion,
  preflight,
  tagCommitFromLsRemote,
  type PreflightInput,
  type PreflightResult,
} from "./release-preflight.ts";
import { expect, test } from "vite-plus/test";

const changelog =
  "# Changelog\n\n## 1.10.0\n\n- [user]: c\n\n## 1.1.0\n\n- [user]: b\n\n## 1.0.1\n\n- [user]: z\n\n## 1.0.0\n\n- [user]: z\n\n## 0.9.0\n\n- [user]: z\n\n## 0.7.0\n\n- [user]: x\n\n## 0.6.0\n\n- [user]: y\n";
const base: PreflightInput = {
  packageJson: JSON.stringify({ version: "1.1.0" }),
  changelog,
  tagCommit: undefined,
  commit: "abc123",
  liveVersion: "1.0",
};

/** Runs the preflight with the given release version, other inputs from base. */
const release = (version: string, overrides: Partial<PreflightInput> = {}): PreflightResult =>
  preflight({ ...base, packageJson: JSON.stringify({ version }), ...overrides });

const firstError = (result: PreflightResult): string | undefined =>
  result.ok ? undefined : result.errors[0];

test("parseVersion takes only strict x.y.z", () => {
  expect(parseVersion("0.7.0")).toEqual([0, 7, 0]);
  expect(parseVersion("0.7")).toBeUndefined();
  expect(parseVersion("v0.7.0")).toBeUndefined();
  expect(parseVersion("0.7.0-beta")).toBeUndefined();
});

test("compareVersions compares numerically, a missing part is 0", () => {
  expect(compareVersions([0, 10, 0], [0, 9, 0])).toBeGreaterThan(0);
  expect(compareVersions([1, 0], [1, 0, 0])).toBe(0);
  expect(compareVersions([0, 7, 0], [1, 0])).toBeLessThan(0);
});

test("packageVersion reads a string version, '' when absent or not a string, undefined for bad JSON", () => {
  expect(packageVersion(JSON.stringify({ version: "1.1.0" }))).toBe("1.1.0");
  expect(packageVersion(JSON.stringify({}))).toBe("");
  expect(packageVersion(JSON.stringify({ version: 110 }))).toBe("");
  expect(packageVersion("null")).toBe("");
  expect(packageVersion("{")).toBeUndefined();
});

test("liveVersionFromLookup reads results[0].version and rejects anything else", () => {
  expect(liveVersionFromLookup(JSON.stringify({ results: [{ version: "1.0" }] }))).toBe("1.0");
  expect(() => liveVersionFromLookup(JSON.stringify({ results: [] }))).toThrow();
  expect(() =>
    liveVersionFromLookup(JSON.stringify({ results: [{ version: "1.0 beta" }] })),
  ).toThrow();
  expect(() => liveVersionFromLookup("<html>")).toThrow();
});

test("a failed App Store lookup rejects, so the preflight cannot pass", async () => {
  const failing = () => Promise.reject(new Error("HTTP 503"));
  await expect(fetchLiveVersion(failing)).rejects.toThrow("HTTP 503");
});

test("an App Store lookup with zero results rejects, so the preflight cannot pass", async () => {
  const empty = () => Promise.resolve(JSON.stringify({ results: [] }));
  await expect(fetchLiveVersion(empty)).rejects.toThrow();
});

test("tagCommitFromLsRemote prefers the peeled commit of an annotated tag", () => {
  const output = [
    "1111\trefs/tags/v0.7.0",
    "2222\trefs/tags/v0.7.0^{}",
    "3333\trefs/tags/v0.6.0",
    "4444\trefs/tags/v0.7.01",
  ].join("\n");
  expect(tagCommitFromLsRemote(output, "v0.7.0")).toBe("2222");
  expect(tagCommitFromLsRemote(output, "v0.6.0")).toBe("3333");
  expect(tagCommitFromLsRemote(output, "v0.8.0")).toBeUndefined();
});

test("a release passes when every rule holds", () => {
  expect(preflight(base)).toEqual({ ok: true, version: "1.1.0" });
});

test("a tag on this commit passes (re-run), a tag on another commit fails", () => {
  expect(preflight({ ...base, tagCommit: "abc123" }).ok).toBe(true);
  const other = preflight({ ...base, tagCommit: "def456" });
  expect(other.ok).toBe(false);
  expect(firstError(other)).toContain("bump the version");
});

const notHigher = (version: string) => ({
  ok: false,
  errors: [
    `version ${version} is not higher than the live App Store version 1.0; Apple would reject it after Android shipped`,
  ],
});

test("0.7.0 against live 1.0 is refused", () => {
  expect(release("0.7.0")).toEqual(notHigher("0.7.0"));
});

test("1.0.0 against live 1.0 is refused (equal)", () => {
  expect(release("1.0.0")).toEqual(notHigher("1.0.0"));
});

test("1.1.0 against live 1.0 passes", () => {
  expect(release("1.1.0", { liveVersion: "1.0" })).toEqual({ ok: true, version: "1.1.0" });
});

test("1.10.0 against live 1.9 passes, and 1.9.0 against live 1.10 is refused (numeric comparison)", () => {
  expect(release("1.10.0", { liveVersion: "1.9", changelog }).ok).toBe(true);
  expect(release("1.9.0", { liveVersion: "1.10" }).ok).toBe(false);
});

test("a missing changelog section fails", () => {
  const result = release("1.2.0");
  expect(result.ok).toBe(false);
  expect(firstError(result)).toContain('no "## 1.2.0" section');
});

test("a non x.y.z version fails and reports every problem it can", () => {
  const result = preflight({ ...base, packageJson: JSON.stringify({ version: "0.7" }) });
  expect(result.ok).toBe(false);
  expect(result.ok === false && result.errors).toEqual([
    'apps/android/package.json version "0.7" is not x.y.z',
  ]);
});

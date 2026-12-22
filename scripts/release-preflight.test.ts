import {
  compareVersions,
  fetchLiveVersion,
  liveVersionFromLookup,
  parseVersion,
  preflight,
  tagCommitFromLsRemote,
  type PreflightInput,
} from "./release-preflight.ts";
import { expect, test } from "vite-plus/test";

const changelog =
  "# Changelog\n\n## 1.0.1\n\n- [user]: z\n\n## 1.0.0\n\n- [user]: z\n\n## 0.9.0\n\n- [user]: z\n\n## 0.7.0\n\n- [user]: x\n\n## 0.6.0\n\n- [user]: y\n";
const base: PreflightInput = {
  packageJson: JSON.stringify({ version: "0.7.0" }),
  changelog,
  tagCommit: undefined,
  commit: "abc123",
  liveVersion: "1.0",
};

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
  expect(preflight(base)).toEqual({ ok: true, version: "0.7.0" });
});

test("a tag on this commit passes (re-run), a tag on another commit fails", () => {
  expect(preflight({ ...base, tagCommit: "abc123" }).ok).toBe(true);
  const other = preflight({ ...base, tagCommit: "def456" });
  expect(other.ok).toBe(false);
  expect(other.ok === false && other.errors[0]).toContain("bump the version");
});

test("a version not higher than the live App Store version fails", () => {
  const result = preflight({
    ...base,
    packageJson: JSON.stringify({ version: "0.9.0" }),
    liveVersion: "1.0",
  });
  expect(result.ok).toBe(false);
  expect(result.ok === false && result.errors[0]).toContain(
    "not higher than the live App Store version 1.0",
  );
  expect(
    preflight({ ...base, packageJson: JSON.stringify({ version: "1.0.0" }), liveVersion: "1.0" })
      .ok,
  ).toBe(false);
  expect(
    preflight({ ...base, packageJson: JSON.stringify({ version: "1.0.1" }), liveVersion: "1.0" })
      .ok,
  ).toBe(true);
});

test("a missing changelog section fails", () => {
  const result = preflight({
    ...base,
    packageJson: JSON.stringify({ version: "0.8.0" }),
    liveVersion: "0.1",
  });
  expect(result.ok).toBe(false);
  expect(result.ok === false && result.errors[0]).toContain('no "## 0.8.0" section');
});

test("a non x.y.z version fails and reports every problem it can", () => {
  const result = preflight({ ...base, packageJson: JSON.stringify({ version: "0.7" }) });
  expect(result.ok).toBe(false);
  expect(result.ok === false && result.errors).toEqual([
    'apps/android/package.json version "0.7" is not x.y.z',
  ]);
});

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, expect, test } from "vite-plus/test";

const SCRIPT = fileURLToPath(new URL("./check-release-version.ts", import.meta.url));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "release-version-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

/** A package.json at the given version, the way the script's package-path argument reads it. */
function packageAt(name: string, version: string): string {
  const file = path.join(dir, name);
  fs.writeFileSync(file, JSON.stringify({ name: "@justus/android", version }));
  return file;
}

function gate(args: string[], script = SCRIPT) {
  const result = spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

test("no version name is a usage error (exit 2)", () => {
  const result = gate([]);
  expect(result.status).toBe(2);
  expect(result.stderr).toContain("usage: check-release-version.ts <version_name>");
});

test("a version name that differs from the package version exits 1", () => {
  const result = gate(["0.6.1", packageAt("mismatch.json", "0.6.0")]);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('Release version "0.6.1" is not the version');
});

test("a matching version name exits 0", () => {
  const result = gate(["v0.6.0", packageAt("match.json", "0.6.0")]);
  expect(result.status).toBe(0);
  expect(result.stdout).toBe("Release version gate: v0.6.0 matches 0.6.0.\n");
});

test("the package-path argument is the file the version is compared with", () => {
  // The committed apps/android/package.json is 1.0.0; the argument must win over it.
  expect(gate(["0.6.0", packageAt("other.json", "0.6.0")]).status).toBe(0);
  expect(gate(["1.0.0", packageAt("other-again.json", "0.6.0")]).status).toBe(1);
});

test("the check still runs when the script is started through a symlink", () => {
  const link = path.join(dir, "check-release-version-link.ts");
  fs.symlinkSync(SCRIPT, link);
  const result = gate(["0.6.1", packageAt("symlink.json", "0.6.0")], link);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('Release version "0.6.1" is not the version');
});

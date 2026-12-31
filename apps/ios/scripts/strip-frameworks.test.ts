import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, test } from "vite-plus/test";

// Runs strip-frameworks.sh against fake frameworks. `xcrun` and `codesign` are
// stubs that log their arguments, so the test checks which calls the script makes.
const script = path.join(path.dirname(fileURLToPath(import.meta.url)), "strip-frameworks.sh");

let dir: string;
let bin: string;
let log: string;
let frameworks: string;

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), "strip-frameworks-"));
  bin = path.join(dir, "bin");
  log = path.join(dir, "calls.log");
  frameworks = path.join(dir, "Frameworks");
  mkdirSync(bin);
  mkdirSync(frameworks);
  for (const tool of ["xcrun", "codesign"]) {
    const stub = path.join(bin, tool);
    writeFileSync(stub, `#!/bin/bash\necho "${tool} $*" >> "$STRIP_TEST_LOG"\n`);
    chmodSync(stub, 0o755);
  }
  writeFileSync(log, "");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function addFramework(name: string, bytes = 100) {
  const fw = path.join(frameworks, `${name}.framework`);
  mkdirSync(fw);
  writeFileSync(path.join(fw, name), "x".repeat(bytes));
  return fw;
}

function run(env: Record<string, string>) {
  return spawnSync("/bin/bash", [script], {
    encoding: "utf8",
    env: {
      PATH: `${bin}:${process.env.PATH}`,
      STRIP_TEST_LOG: log,
      TARGET_BUILD_DIR: dir,
      FRAMEWORKS_FOLDER_PATH: "Frameworks",
      ...env,
    },
  });
}

const calls = () => readFileSync(log, "utf8").trim().split("\n").filter(Boolean);

test("a Debug build strips nothing, even with frameworks present", () => {
  addFramework("BareKit");
  const result = run({ CONFIGURATION: "Debug" });
  expect(result.status).toBe(0);
  expect(result.stdout).toContain("Debug build, nothing to strip");
  expect(calls()).toEqual([]);
});

test("a build with no frameworks folder exits 0 without calls", () => {
  rmSync(frameworks, { recursive: true });
  const result = run({ CONFIGURATION: "Release" });
  expect(result.status).toBe(0);
  expect(result.stdout).toContain("nothing to strip");
  expect(calls()).toEqual([]);
});

test("a Release build strips each framework binary and signs it again, keeping its metadata", () => {
  const barekit = addFramework("BareKit");
  const addon = addFramework("addon_a");
  const result = run({ CONFIGURATION: "Release", EXPANDED_CODE_SIGN_IDENTITY: "ABC123" });
  expect(result.status).toBe(0);
  expect(result.stdout).toContain("2 framework(s) processed");
  expect(calls()).toEqual([
    `xcrun strip -x -S ${path.join(barekit, "BareKit")}`,
    `codesign --force --sign ABC123 --preserve-metadata=identifier,entitlements,flags --timestamp ${barekit}`,
    `codesign --verify --strict ${barekit}`,
    `xcrun strip -x -S ${path.join(addon, "addon_a")}`,
    `codesign --force --sign ABC123 --preserve-metadata=identifier,entitlements,flags --timestamp ${addon}`,
    `codesign --verify --strict ${addon}`,
  ]);
});

test("without an identity, or with signing off, it signs ad hoc", () => {
  const fw = addFramework("BareKit");
  run({ CONFIGURATION: "Release", EXPANDED_CODE_SIGN_IDENTITY: "" });
  run({
    CONFIGURATION: "Release",
    EXPANDED_CODE_SIGN_IDENTITY: "ABC123",
    CODE_SIGNING_ALLOWED: "NO",
  });
  const signs = calls().filter((c) => c.startsWith("codesign --force"));
  const signed = `codesign --force --sign - --preserve-metadata=identifier,entitlements,flags --timestamp=none ${fw}`;
  expect(signs).toEqual([signed, signed]);
});

test("a framework without a binary fails the build", () => {
  const fw = addFramework("BareKit");
  rmSync(path.join(fw, "BareKit"));
  const result = run({ CONFIGURATION: "Release" });
  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain(
    `error: strip-frameworks: ${path.join(fw, "BareKit")} is missing`,
  );
  expect(calls()).toEqual([]);
});

test("a failed strip stops before signing", () => {
  addFramework("BareKit");
  writeFileSync(path.join(bin, "xcrun"), "#!/bin/bash\nexit 1\n");
  const result = run({ CONFIGURATION: "Release" });
  expect(result.status).not.toBe(0);
  expect(existsSync(log) && readFileSync(log, "utf8")).not.toContain("codesign");
});

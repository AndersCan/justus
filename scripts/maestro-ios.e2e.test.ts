import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { afterEach, describe, expect, test } from "vite-plus/test";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

const script = join(import.meta.dirname, "maestro-ios.ts");
const deviceType = "com.apple.CoreSimulator.SimDeviceType.iPhone-17";
const runtime = "com.apple.CoreSimulator.SimRuntime.iOS-26-0";

/**
 * Runs --invite with stub xcrun, maestro, node and pkill binaries. The stub node fails the build
 * step, so the real build-ios.ts (which rewrites tracked iOS inputs) and the Xcode daemon
 * cleanup never run. The script then fails; its exit handler still runs, so calls.log holds every
 * Simulator call it made and every stubbed call.
 */
function runInvite(): string {
  const dir = mkdtempSync(join(tmpdir(), "maestro-ios-invite-"));
  const bin = join(dir, "bin");
  const calls = join(dir, "calls.log");
  const list = join(dir, "list.json");
  mkdirSync(bin);
  writeFileSync(
    list,
    JSON.stringify({
      devices: {
        [runtime]: [
          {
            name: "Justus invite walk",
            state: "Shutdown",
            udid: "USER-UDID-KEEP-ME",
            deviceTypeIdentifier: deviceType,
          },
          {
            name: "iPhone 17",
            state: "Shutdown",
            udid: "IPHONE-UDID",
            deviceTypeIdentifier: deviceType,
          },
        ],
      },
    }),
  );
  const stubs: Record<string, string> = {
    xcrun: `#!/bin/sh
echo "xcrun $*" >> "${calls}"
case "$*" in
  "simctl list devices -j"|"simctl list devices available -j") cat "${list}";;
  "simctl create"*) echo NEW-UDID;;
esac
exit 0
`,
    maestro: "#!/bin/sh\nexit 0\n",
    node: `#!/bin/sh
echo "node $*" >> "${calls}"
exit 1
`,
    pkill: `#!/bin/sh
echo "pkill $*" >> "${calls}"
exit 0
`,
  };
  for (const [name, body] of Object.entries(stubs)) {
    const file = join(bin, name);
    writeFileSync(file, body);
    chmodSync(file, 0o755);
  }
  // The script itself runs under the real node; only its child `node` call hits the stub.
  spawnSync(process.execPath, [script, "--invite"], {
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
    encoding: "utf8",
  });
  return readFileSync(calls, "utf8");
}

test("--invite removes only the Simulator it created, not a same-named user Simulator", () => {
  const log = runInvite();
  expect(log).toContain("xcrun simctl create Justus invite walk");
  expect(log).not.toContain("USER-UDID-KEEP-ME");
  expect(log).toContain("xcrun simctl delete NEW-UDID");
}, 60_000); // the script goes on to its build step before failing; that can outlast the 5 s default

describe("#1190 --invite does not run the real iOS build", () => {
  test("the build step goes to a stub and never reaches the real build-ios.ts", () => {
    const log = runInvite();
    expect(log.split("\n").filter((line) => line.startsWith("node "))).toEqual([
      "node apps/ios/scripts/build-ios.ts",
    ]);
    expect(log).not.toContain("pkill");
  }, 60_000);
});

const walkDirs: string[] = [];

/**
 * Runs the whole script in a scratch copy of its root, with every tool stubbed to succeed, so it
 * reaches the Maestro walk. Returns the arguments of that `maestro` call and the script's output.
 */
function runWalk(invite: boolean): { dir: string; args: string[]; stdout: string } {
  const dir = mkdtempSync(join(tmpdir(), "maestro-ios-walk-"));
  walkDirs.push(dir);
  const bin = join(dir, "bin");
  const scripts = join(dir, "scripts");
  const list = join(dir, "list.json");
  const maestroArgs = join(dir, "maestro-args.txt");
  mkdirSync(bin);
  mkdirSync(scripts);
  mkdirSync(join(dir, "apps/ios/build/dd/Build/Products/Debug-iphonesimulator/Justus.app"), {
    recursive: true,
  });
  mkdirSync(join(dir, "docs/site/public"), { recursive: true });
  for (const name of ["maestro-ios.ts", "maestro-ios-lib.ts"]) {
    writeFileSync(join(scripts, name), readFileSync(join(import.meta.dirname, name), "utf8"));
  }
  writeFileSync(
    list,
    JSON.stringify({
      devices: {
        [runtime]: [
          {
            name: "iPhone 17",
            state: "Shutdown",
            udid: "IPHONE-UDID",
            deviceTypeIdentifier: deviceType,
          },
        ],
      },
    }),
  );
  const stubs: Record<string, string> = {
    xcrun: `#!/bin/sh
case "$*" in
  "simctl list devices -j"|"simctl list devices available -j") cat "${list}";;
  "simctl create"*) echo NEW-UDID;;
  "simctl spawn"*) echo 1;;
esac
exit 0
`,
    maestro: `#!/bin/sh
printf '%s\\n' "$@" > "${maestroArgs}"
exit 0
`,
    node: "#!/bin/sh\nexit 0\n",
    xcodebuild: "#!/bin/sh\nexit 0\n",
    pgrep: "#!/bin/sh\nexit 1\n",
    pkill: "#!/bin/sh\nexit 0\n",
    sleep: "#!/bin/sh\nexit 0\n",
  };
  for (const [name, body] of Object.entries(stubs)) {
    const file = join(bin, name);
    writeFileSync(file, body);
    chmodSync(file, 0o755);
  }
  const result = spawnSync(
    process.execPath,
    [join(scripts, "maestro-ios.ts"), ...(invite ? ["--invite"] : [])],
    {
      cwd: dir,
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
      encoding: "utf8",
    },
  );
  return {
    dir,
    args: readFileSync(maestroArgs, "utf8").trimEnd().split("\n"),
    stdout: result.stdout,
  };
}

afterEach(() => {
  for (const dir of walkDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("#1190 the old iOS driver is waited on before each walk", () => {
  test("pgrep finds nothing, so the script reports the old driver gone", () => {
    const { stdout } = runWalk(false);
    const driverLines = stdout.split("\n").filter((line) => line.includes("Old iOS driver"));
    expect(driverLines).toEqual(["Old iOS driver gone", "Old iOS driver gone"]);
  }, 60_000);
});

describe("#1190 the Maestro walk gets the invite page only with --invite", () => {
  test("--invite passes the invite page's port to Maestro as PAGE", () => {
    const { dir, args, stdout } = runWalk(true);
    const port = /Invite page on port (\d+)/.exec(stdout)?.[1];
    expect(typeof port).toBe("string");
    expect(args).toEqual([
      "--device",
      "NEW-UDID",
      "test",
      "-e",
      `PAGE=http://127.0.0.1:${port}`,
      "--test-output-dir",
      join(dir, ".maestro/out"),
      ".maestro/ios/invite-page.yaml",
    ]);
  }, 60_000);

  test("without --invite Maestro gets no PAGE argument", () => {
    const { dir, args } = runWalk(false);
    expect(args).toEqual([
      "--device",
      "IPHONE-UDID",
      "test",
      "--test-output-dir",
      join(dir, ".maestro/out"),
      ".maestro/flows/first-run.yaml",
    ]);
  }, 60_000);
});

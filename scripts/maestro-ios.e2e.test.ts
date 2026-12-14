import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { describe, expect, test } from "vite-plus/test";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

const script = join(import.meta.dirname, "maestro-ios.mjs");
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

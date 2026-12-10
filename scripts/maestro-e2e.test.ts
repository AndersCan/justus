import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vite-plus/test";

const script = join(import.meta.dirname, "maestro-e2e.sh");

// Runs the script's real retry functions against a stub `maestro` and `adb`.
function run(mode: "drop-once" | "drop-twice" | "assert" | "adb-gone") {
  const dir = mkdtempSync(join(tmpdir(), "maestro-retry-"));
  const adb = join(dir, "adb");
  writeFileSync(
    adb,
    `#!/bin/sh\n${mode === "adb-gone" ? 'case "$3" in get-state) echo offline;; esac' : 'case "$3" in get-state) echo device;; esac'}\nexit 0\n`,
  );
  chmodSync(adb, 0o755);
  const driver = join(dir, "driver.sh");
  writeFileSync(
    driver,
    `set -uo pipefail
OUT_DIR="${dir}/out"; SERIAL=emulator-5554; ADB="${adb}"; FLOWS_DIR=x; DOCUMENTS_UI=docs.ui; ADB_RETURN_TIMEOUT=1
COUNT="${dir}/count"; echo 0 > "$COUNT"; mkdir -p "$OUT_DIR"
maestro() {
  local n=$(( $(cat "$COUNT") + 1 )); echo $n > "$COUNT"
  sleep 0.1; local d="$OUT_DIR/ts$n/logs"; mkdir -p "$d"
  case "${mode}:$n" in
    drop-once:1|drop-twice:*|adb-gone:*) echo "device offline" > "$d/maestro.log"; return 1;;
    assert:*) echo "Assertion is false" > "$d/maestro.log"; return 1;;
    *) echo ok > "$d/maestro.log"; return 0;;
  esac
}
eval "$(sed -n '/^run_maestro() {/p; /^adb_dropped() {/,/^}/p; /^wait_for_adb() {/,/^}/p; /^run_maestro_suite() {/,/^}/p' "${script}")"
run_maestro_suite; rc=$?
echo "rc=$rc calls=$(cat "$COUNT")"
`,
  );
  const r = spawnSync("bash", [driver], { encoding: "utf8", timeout: 30_000 });
  return { out: r.stdout };
}

test("one adb drop is run again and passes", () => {
  expect(run("drop-once").out).toContain("rc=0 calls=2");
});

test("two adb drops fail the suite", () => {
  expect(run("drop-twice").out).toContain("rc=1 calls=2");
});

test("an assertion failure is not run again", () => {
  expect(run("assert").out).toContain("rc=1 calls=1");
});

test("a device that never returns fails fast", () => {
  const { out } = run("adb-gone");
  expect(out).toContain("rc=1 calls=1");
  expect(out).toContain("did not come back");
});

// Runs the script's variant pick and screen-lock step against a stub `adb` that records its calls.
function setup(env: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), "maestro-setup-"));
  const adb = join(dir, "adb");
  writeFileSync(adb, `#!/bin/sh\necho "$*" >> "${dir}/calls"\nexit 0\n`);
  chmodSync(adb, 0o755);
  const driver = join(dir, "driver.sh");
  writeFileSync(
    driver,
    `set -uo pipefail
SERIAL=emulator-5554; ADB="${adb}"; : > "${dir}/calls"
eval "$(sed -n '/^VARIANT=/,/^fi$/p; /^"\\$ADB" -s "\\$SERIAL" shell locksettings set-pin 1111/p' "${script}")"
echo "apk=$APK"; cat "${dir}/calls"
`,
  );
  const r = spawnSync("bash", [driver], {
    encoding: "utf8",
    timeout: 30_000,
    env: { ...process.env, ...env },
  });
  return r.stdout;
}

const pin = "-s emulator-5554 shell locksettings set-pin 1111";

test("the debug variant is the default and the screen PIN is set", () => {
  expect(setup({ JUSTUS_VARIANT: "" }).split("\n")).toEqual([
    "apk=apps/android/app/build/outputs/apk/debug/app-debug.apk",
    pin,
    "",
  ]);
});

test("the release variant builds the release APK and sets the screen PIN", () => {
  expect(setup({ JUSTUS_VARIANT: "release" }).split("\n")).toEqual([
    "apk=apps/android/app/build/outputs/apk/release/app-release.apk",
    pin,
    "",
  ]);
});

// Runs the script's share-in inbox check against a stub app storage with the given batches. When
// `readable` is false the app data dir does not exist, so run-as and the cd into it fail.
function shareInCheck(batches: string[][], readable = true) {
  const dir = mkdtempSync(join(tmpdir(), "maestro-share-in-"));
  const inbox = join(dir, "app/cache/bare-cache/shared-in");
  if (readable) mkdirSync(inbox, { recursive: true });
  batches.forEach((files, i) => {
    mkdirSync(join(inbox, `b${i}`), { recursive: true });
    for (const f of files) writeFileSync(join(inbox, `b${i}`, f), "");
  });
  const driver = join(dir, "driver.sh");
  writeFileSync(
    driver,
    `set -uo pipefail
OUT_DIR="${dir}/out"; SERIAL=emulator-5554; ADB=true
run_as() { (cd "${dir}/app" && sh -c "$1"); }
sleep() { :; }
eval "$(sed -n '/^# 5a\\./,/^# 5b\\./p' "${script}")"
echo "rc=0"
`,
  );
  const r = spawnSync("bash", [driver], { encoding: "utf8", timeout: 30_000 });
  return r.stdout;
}

test("an empty inbox passes the share-in check", () => {
  expect(shareInCheck([])).toContain("share-in: ok");
});

test("a batch left in the inbox fails the share-in check", () => {
  expect(shareInCheck([["0.jpeg", "1.png", "batch.json"]])).not.toContain("share-in: ok");
});

test("two batches left in the inbox fail the share-in check", () => {
  expect(shareInCheck([["batch.json"], ["batch.json"]])).not.toContain("share-in: ok");
});

describe("#1171 the share-in check fails when app storage cannot be read", () => {
  test("app storage that run-as cannot reach fails the check instead of passing it", () => {
    const out = shareInCheck([], false);
    expect(out).toContain("could not read the inbox");
    expect(out).not.toContain("share-in: ok");
  });
});

describe("#1142 the suite does not uninstall a real phone", () => {
  test("a real phone without JUSTUS_WIPE_DEVICE is refused before any uninstall", () => {
    const dir = mkdtempSync(join(tmpdir(), "maestro-real-phone-"));
    const sdk = join(dir, "sdk");
    const calls = join(dir, "calls");
    mkdirSync(join(sdk, "platform-tools"), { recursive: true });
    mkdirSync(join(sdk, "emulator"));
    const adb = join(sdk, "platform-tools/adb");
    writeFileSync(adb, `#!/bin/sh\necho "$*" >> "${calls}"\nexit 0\n`);
    chmodSync(adb, 0o755);
    const emulator = join(sdk, "emulator/emulator");
    writeFileSync(emulator, "#!/bin/sh\nexit 0\n");
    chmodSync(emulator, 0o755);
    const r = spawnSync("bash", [script, "R58PHONE"], {
      encoding: "utf8",
      timeout: 30_000,
      env: { ...process.env, ANDROID_HOME: sdk, JUSTUS_WIPE_DEVICE: "" },
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("JUSTUS_WIPE_DEVICE=1");
    const adbCalls = existsSync(calls) ? readFileSync(calls, "utf8") : "";
    expect(adbCalls).not.toContain("uninstall");
  });
});

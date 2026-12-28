#!/usr/bin/env node
// Walks .maestro/flows/first-run.yaml on an iPhone Simulator (up to the share menu), or with
// --ipad .maestro/ios/ipad-share.yaml on an iPad Simulator, or with --invite
// .maestro/ios/invite-page.yaml (Safari, the invite page, then the app), or with --captures
// .maestro/ios/store-captures.yaml (the Settings and Help screens for the App Store images, written to
// store-listing/captures/ios/). Builds the Debug app, boots the first available Simulator, installs,
// and runs Maestro.
// Manual run only (no CI job). --invite is the only check of the iOS Open in Justus handoff.
import { chooseSimulator, flowFor, listeningPort, pageFile } from "./maestro-ios-lib.ts";
import type { SimulatorDevice } from "./maestro-ios-lib.ts";
import {
  cpSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ipad = process.argv.includes("--ipad");
const invite = process.argv.includes("--invite");
const captures = process.argv.includes("--captures");
const flow = flowFor({ ipad, invite, captures });
const derived = path.join(root, "apps/ios/build/dd");
const app = path.join(derived, "Build/Products/Debug-iphonesimulator/Justus.app");
const out = path.join(root, ".maestro/out");
const bundleId = "no.cankode.justus";
const inviteDeviceName = "Justus invite walk";
const inviteUdidFile = path.join(out, "invite-simulator.udid");
const driverId = "dev.mobile.maestro-driver-iosUITests.xctrunner";
/**
 * --captures: Maestro writes takeScreenshot files only inside its own output folder, so the script
 * looks them up by name after the walk and copies them to where the store images read them.
 */
const capturesDir = path.join(root, "store-listing/captures/ios");
const captureNames = ["opened", "typed", "closed", "again"];
const faceMatchNote = "com.apple.BiometricKit_Sim.pearl.match";
const startedAt = Date.now();

interface SimctlDevice extends SimulatorDevice {
  deviceTypeIdentifier: string;
}

interface WalkResult {
  status: number;
  text: string;
}

function fail(message: string): never {
  console.error(`✗ ${message}`);
  process.exit(1);
}

interface CommandOptions {
  args: string[];
}

function run(command: string, options: CommandOptions) {
  return spawnSync(command, options.args, { cwd: root, stdio: "inherit" });
}

function capture(command: string, options: CommandOptions) {
  return spawnSync(command, options.args, { cwd: root, encoding: "utf8" });
}

function removeSimulator(udid: string) {
  run("xcrun", { args: ["simctl", "shutdown", udid] });
  run("xcrun", { args: ["simctl", "delete", udid] });
}

/**
 * --invite erases its Simulator, so it gets a fresh one this script owns: the chosen device may
 * hold another app's data. Ownership is the UDID recorded in inviteUdidFile, not the name: a
 * user's own Simulator may share it. A UDID left by an earlier killed run goes first; the exit
 * handler removes this run's.
 */
function createInviteSimulator(picked: SimctlDevice & { runtime: string }) {
  if (existsSync(inviteUdidFile)) {
    const stale = readFileSync(inviteUdidFile, "utf8").trim();
    if (stale) removeSimulator(stale);
    rmSync(inviteUdidFile, { force: true });
  }
  const created = capture("xcrun", {
    args: ["simctl", "create", inviteDeviceName, picked.deviceTypeIdentifier, picked.runtime],
  });
  if (created.status !== 0) fail(`could not create the invite Simulator: ${created.stderr}`);
  const udid = created.stdout.trim();
  mkdirSync(out, { recursive: true });
  writeFileSync(inviteUdidFile, udid);
  process.on("exit", () => {
    removeSimulator(udid);
    rmSync(inviteUdidFile, { force: true });
  });
  return { udid, name: inviteDeviceName };
}

/**
 * The newest file of that name written during this run under the repo's .maestro folder or
 * Maestro's own ~/.maestro, or undefined.
 */
function newestCapture(fileName: string): string | undefined {
  const folders = [path.join(root, ".maestro"), path.join(homedir(), ".maestro")];
  const found = capture("find", { args: [...folders.filter(existsSync), "-name", fileName] });
  const files = (found.stdout ?? "").split("\n").filter((file) => file !== "");
  const fresh = files.filter((file) => statSync(file).mtimeMs >= startedAt);
  fresh.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  return fresh[0];
}

function unsafeIsFile(file: string) {
  return existsSync(file) && statSync(file).isFile();
}

function unsafeReadFile(file: string) {
  return readFileSync(file);
}

function portOf(server: Server): number {
  return listeningPort(server) ?? fail("the invite page is not listening");
}

async function main() {
  if (capture("which", { args: ["maestro"] }).status !== 0) {
    fail("maestro not on PATH: install Maestro 2.12.1");
  }

  const device = ipad ? "iPad" : "iPhone";
  const list: { devices: Record<string, SimctlDevice[]> } = JSON.parse(
    capture("xcrun", { args: ["simctl", "list", "devices", "available", "-j"] }).stdout,
  );
  const wantedRuntime = process.env.SIM_RUNTIME ?? "";
  for (const [runtime, devices] of Object.entries(list.devices)) {
    console.log(runtime, devices.map((one) => one.name).join(", "));
    list.devices[runtime] = runtime.includes(wantedRuntime)
      ? devices.filter((one) => /^iPhone \d+( Pro)?$/.test(one.name))
      : [];
  }
  const picked = chooseSimulator(list, { ipad, largest: false });
  if (!picked) fail(`no ${device} Simulator: install an iOS runtime`);
  // iPhone SE models have Touch ID, not Face ID.
  const { udid, name } = invite ? createInviteSimulator(picked) : picked;
  console.log(`Simulator: ${name} (${udid})`);

  {
    if (run("node", { args: ["apps/ios/scripts/build-ios.ts"] }).status !== 0) {
      fail("build-ios.ts failed");
    }
    let resolved = false;
    for (let attempt = 1; attempt <= 4 && !resolved; attempt++) {
      const project = ["-project", "apps/ios/justus.xcodeproj", "-scheme", "justus"];
      resolved =
        run("xcodebuild", {
          args: ["-resolvePackageDependencies", ...project, "-derivedDataPath", derived],
        }).status === 0;
      // Backoff between package download attempts.
      if (!resolved) spawnSync("sleep", [String(attempt * 15)]);
    }
    if (!resolved) fail("Swift package resolution failed");
    const build = run("xcodebuild", {
      args: [
        "build",
        "-project",
        "apps/ios/justus.xcodeproj",
        "-scheme",
        "justus",
        "-destination",
        `id=${udid}`,
        "-derivedDataPath",
        derived,
        "CODE_SIGNING_ALLOWED=NO",
      ],
    });
    if (build.status !== 0) fail("xcodebuild failed");
    // The build leaves its daemons resident; on the 7 GB runner they starve the Simulator and Maestro's first launch hangs.
    for (const daemon of ["XCBBuildService", "SWBBuildService", "swift-build"])
      spawnSync("pkill", ["-x", daemon]);
  }
  if (!existsSync(app)) fail(`Justus.app not found at ${app}`);

  if (invite) {
    // Safari's first-run tip covers the page and Maestro cannot see it: hide every tip before Safari's first launch.
    run("xcrun", { args: ["simctl", "boot", udid] });
    run("xcrun", { args: ["simctl", "bootstatus", udid, "-b"] });
    const hide = ["spawn", udid, "defaults", "write", "com.apple.mobilesafari"];
    if (
      run("xcrun", { args: ["simctl", ...hide, "com.apple.TipKit.HideAllTips", "-bool", "true"] })
        .status !== 0
    ) {
      fail("could not hide Safari's tips");
    }
    // Boot again so Safari reads the tips it was just told to hide.
    run("xcrun", { args: ["simctl", "shutdown", udid] });
  }
  run("xcrun", { args: ["simctl", "boot", udid] }); // fails harmlessly when already booted
  if (run("xcrun", { args: ["simctl", "bootstatus", udid, "-b"] }).status !== 0) {
    fail("Simulator did not boot");
  }
  if (invite) {
    // Safari's first launch can outlast the Simulator's 10 s openLink wait: warm it up and quit it.
    run("xcrun", { args: ["simctl", "launch", udid, "com.apple.mobilesafari"] });
    spawnSync("sleep", ["20"]);
    run("xcrun", { args: ["simctl", "terminate", udid, "com.apple.mobilesafari"] });
  }
  run("xcrun", { args: ["simctl", "uninstall", udid, bundleId] });
  if (run("xcrun", { args: ["simctl", "install", udid, app] }).status !== 0) fail("install failed");

  // iPhone: enrol a Face ID so the first-run card offers App lock (the walk declines it).
  if (!ipad) {
    const enrolment = "com.apple.BiometricKit.enrollmentChanged";
    function notify(args: string[]) {
      return run("xcrun", { args: ["simctl", "spawn", udid, "notifyutil", ...args] });
    }
    notify(["-s", enrolment, "1"]);
    notify(["-p", enrolment]);
    const state = capture("xcrun", {
      args: ["simctl", "spawn", udid, "notifyutil", "-g", enrolment],
    });
    if (!String(state.stdout).trim().endsWith("1")) {
      fail(`Face ID enrolment did not take on ${udid}`);
    }
  }

  // --captures: the store images show Apple's usual status bar, not the runner's clock.
  if (captures) {
    const bar = ["simctl", "status_bar", udid, "override", "--time", "9:41"];
    const full = ["--batteryState", "charged", "--batteryLevel", "100"];
    const signal = ["--wifiBars", "3", "--cellularMode", "active", "--cellularBars", "4"];
    if (run("xcrun", { args: [...bar, ...full, ...signal] }).status !== 0) {
      fail("could not set the Simulator status bar");
    }
  }

  // --invite: serve docs/site/public under /justus/ on a local port, as GitHub Pages does.
  let pages: Server | undefined;
  if (invite) {
    const publicDir = path.join(root, "docs/site/public");
    const types: Record<string, string> = { ".html": "text/html", ".js": "text/javascript" };
    const server = createServer((request, response) => {
      const pathname = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
      const file = pageFile(publicDir, { pathname, isFile: unsafeIsFile });
      response.writeHead(
        file ? 200 : 404,
        file ? { "content-type": types[path.extname(file)] ?? "text/plain" } : {},
      );
      response.end(file ? unsafeReadFile(file) : "not found");
    });
    pages = server;
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    console.log(`Invite page on port ${portOf(server)}`);
  }

  // Maestro leaves the xcodebuild that hosts its iOS driver running when it gives up on
  // "driver not ready in time"; that kills the next try's driver, so stop it first.
  function stopIosDriver() {
    run("pkill", { args: ["-f", `xcodebuild.*${udid}`] });
    run("xcrun", { args: ["simctl", "terminate", udid, driverId] });
    // pkill does not wait: poll until the old xcodebuild is gone before the next driver starts.
    for (let waited = 0; waited < 30; waited++) {
      if (capture("pgrep", { args: ["-f", `xcodebuild.*${udid}`] }).status !== 0) {
        console.log("Old iOS driver gone");
        return;
      }
      spawnSync("sleep", ["1"]);
    }
    console.log("Old iOS driver still running");
  }

  // Stream Maestro's output to the job log and the attempt file as it arrives, so a hung step
  // or a cancelled job still shows where it stopped.
  function maestroWalk(log: string) {
    return new Promise<WalkResult>((resolve) => {
      const file = createWriteStream(log);
      let text = "";
      const pageArgs = pages ? ["-e", `PAGE=http://127.0.0.1:${portOf(pages)}`] : [];
      const child = spawn(
        "maestro",
        ["--device", udid, "test", ...pageArgs, "--test-output-dir", out, flow],
        {
          cwd: root,
          env: { ...process.env, MAESTRO_DRIVER_STARTUP_TIMEOUT: "180000" },
        },
      );
      function tee(chunk: string | Buffer) {
        process.stdout.write(chunk);
        file.write(chunk);
        text += chunk.toString();
      }
      // Maestro can hang after a driver call fails: a cold walk takes about 9 minutes, so this limits total time, not stalls.
      const hung = setTimeout(
        () => {
          tee("\nMaestro walk hung: killing it\n");
          child.kill("SIGKILL");
        },
        10 * 60 * 1000,
      );
      child.stdout.on("data", tee);
      child.stderr.on("data", tee);
      child.on("error", (error) => {
        tee(`${error.message}\n`);
        file.end(() => resolve({ status: 1, text }));
      });
      child.on("close", (code) => {
        clearTimeout(hung);
        file.end(() => resolve({ status: code ?? 1, text }));
      });
    });
  }

  mkdirSync(out, { recursive: true });
  /**
   * --captures turns App lock on, which opens the Face ID prompt; Maestro cannot answer it, so a
   * matching face is sent every two seconds for the whole walk (nothing happens without a prompt).
   */
  const faceMatch = captures
    ? setInterval(() => {
        spawn("xcrun", ["simctl", "spawn", udid, "notifyutil", "-p", faceMatchNote], {
          stdio: "ignore",
        });
      }, 2000)
    : undefined;
  let status = 1;
  for (let attempt = 1; attempt <= 2; attempt++) {
    stopIosDriver();
    console.log(`Maestro walk (${name}), attempt ${attempt}`);
    const result = await maestroWalk(path.join(out, `maestro-attempt-${attempt}.txt`));
    status = result.status;
    const driverFailed = [
      "driver not ready in time",
      "XCTPerformOnMainRunLoop",
      "Maestro walk hung",
      "Simulator device failed to open", // Safari still starting when openLink asked for it
    ];
    /**
     * --captures starts from a fresh install each time, so any failure (a slow cold start, the Face ID
     * prompt timing out) is worth one more try.
     */
    const retryable = captures || driverFailed.some((text) => result.text.includes(text));
    if (status === 0 || !retryable) break;
    console.log("The Maestro walk failed in a way worth retrying: trying once more");
  }
  stopIosDriver();
  pages?.close();
  clearInterval(faceMatch);

  if (captures && status === 0) {
    mkdirSync(capturesDir, { recursive: true });
    for (const captureName of captureNames) {
      const shot = newestCapture(`store-capture-${captureName}.png`);
      if (!shot) fail(`the walk passed but no store-capture-${captureName}.png was written`);
      cpSync(shot, path.join(capturesDir, `${captureName}.png`));
    }
    const written = path.relative(root, capturesDir);
    console.log(`Captures written to ${written}/`);
  }

  // A crash during the run is a failure even when the flow passed.
  const reports = path.join(homedir(), "Library/Logs/DiagnosticReports");
  const crashes = existsSync(reports)
    ? readdirSync(reports).filter(
        (file) =>
          file.startsWith("Justus") &&
          file.endsWith(".ips") &&
          statSync(path.join(reports, file)).mtimeMs >= startedAt,
      )
    : [];
  for (const file of crashes) {
    mkdirSync(path.join(out, "crash"), { recursive: true });
    cpSync(path.join(reports, file), path.join(out, "crash", file));
  }
  if (crashes.length > 0) {
    console.error(`✗ Justus crashed during the walk: ${crashes.join(", ")}`);
    status = 1;
  }

  if (status !== 0) {
    const logs = capture("xcrun", {
      args: [
        "simctl",
        "spawn",
        udid,
        "log",
        "show",
        "--last",
        "30m",
        "--style",
        "compact",
        "--predicate",
        'process == "Justus"',
      ],
    });
    writeFileSync(path.join(out, "app-log.txt"), logs.stdout ?? "");
    // The web view's console (the "[welcome] lock status" lines) lands in the app's own justus-log-*.jsonl,
    // not in the system log.
    const container = capture("xcrun", {
      args: ["simctl", "get_app_container", udid, bundleId, "data"],
    });
    const dataDir = (container.stdout ?? "").trim();
    if (container.status === 0 && dataDir !== "") {
      const found = capture("find", { args: [dataDir, "-name", "justus-log-*.jsonl"] });
      const files = (found.stdout ?? "").split("\n").filter((file) => file !== "");
      mkdirSync(path.join(out, "web-log"), { recursive: true });
      for (const file of files) cpSync(file, path.join(out, "web-log", path.basename(file)));
    }
  }
  process.exit(status);
}

await main();

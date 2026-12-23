#!/usr/bin/env node
/**
 * Plays a video in the built app on a simulator (`play-check/PlayCheck.swift` does it from inside
 * the app), without XCTest, which costs a small Mac minutes. `apps/ios/build/play-video` holds what
 * it saw so far. Usage: node apps/ios/scripts/play-video.ts <simulator id> <Justus.app>
 * In parts: `--library` only builds what goes into the app, and `--launched <simulator id>` waits
 * for an app that somebody else launched with it, then judges.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const iosDir = path.resolve(import.meta.dirname, "..");
const out = path.join(iosDir, "build/play-video");
const log = path.join(out, "page.txt");
const library = path.join(out, "PlayCheck.dylib");
const minute = 60_000;

/** What the app must have said, by the first words of the line, and what is wrong without it. */
const wanted: [name: string, isGood: (said: string) => boolean][] = [
  ["played", isPlayed],
  // The clip's own tone, to the nearest step of the meter.
  ["heard", (said) => /^4[34]\d Hz$/.test(said)],
  ["broken", (said) => /^[1-9]\d* loads, first 404; (?!done )/.test(said)],
];

function isPlayed(said: string): boolean {
  if (!said.startsWith("done ")) return false;
  const facts = JSON.parse(said.slice("done ".length));
  const isWhole = facts.width === 640 && facts.height === 360 && Math.abs(facts.duration - 180) < 1;
  return isWhole && facts.sound && facts.part === "206 1000" && !facts.wasBuffered;
}

interface RunOptions {
  limit: number;
  env?: Record<string, string>;
}

/** A Mac that is out of breath can hang any of these, so each has a limit. */
function run(command: string[], options: RunOptions): string {
  const [name = "", ...args] = command;
  const started = Date.now();
  try {
    return execFileSync(name, args, {
      encoding: "utf8",
      env: { ...process.env, ...options.env },
      killSignal: "SIGKILL",
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["ignore", "pipe", "inherit"],
      timeout: options.limit,
    });
  } finally {
    const seconds = Math.round((Date.now() - started) / 1000);
    console.log(`${seconds} s for`, ...command.slice(0, 5));
  }
}

/** For what may fail without harm. */
function tryRun(command: string[], options: RunOptions): string {
  try {
    return run(command, options);
  } catch (error: unknown) {
    console.log(String(error).split("\n")[0]);
    return "";
  }
}

function buildLibrary(): void {
  const sdk = run(["xcrun", "--sdk", "iphonesimulator", "--show-sdk-path"], {
    limit: minute,
  }).trim();
  const target = ["-target", "arm64-apple-ios16.4-simulator"];
  const start = path.join(out, "start.o");
  const source = path.join(iosDir, "play-check/start.c");
  run(["xcrun", "clang", ...target, "-isysroot", sdk, "-c", source, "-o", start], {
    limit: minute,
  });
  const folders = ["play-check", "app/Logic", "app/Video"].map((name) => path.join(iosDir, name));
  const swift = run(["find", ...folders, "-name", "*.swift"], { limit: minute })
    .trim()
    .split("\n");
  swift.push(
    path.join(iosDir, "app/SharedCopies.swift"),
    path.join(iosDir, "Tests/VideoClips.swift"),
  );
  const kind = ["-emit-library", "-module-name", "PlayCheck", "-swift-version", "5", "-O"];
  run(["xcrun", "swiftc", ...target, "-sdk", sdk, ...kind, ...swift, start, "-o", library], {
    limit: 5 * minute,
  });
  // Missing before iOS 26, and then the app ends at launch without a word from the check.
  if (run(["otool", "-L", library], { limit: minute }).includes("libswiftWebKit")) {
    throw new Error("the check needs libswiftWebKit, which only iOS 26 and later have");
  }
}

function saidOf(name: string): string | undefined {
  return new RegExp(`^\\S+ ${name} (.*)$`, "m").exec(readFileSync(log, "utf8"))?.[1];
}

interface WaitOptions {
  end: number;
}

/** Waits until the app said `name`, or cannot any more. */
async function waitFor(name: string, options: WaitOptions): Promise<void> {
  const { end } = options;
  while (saidOf(name) === undefined && saidOf("error") === undefined && Date.now() < end) {
    await sleep(1000);
  }
}

interface Screenshot {
  udid: string;
  name: string;
}

function takeScreenshot(shot: Screenshot): void {
  const file = path.join(out, `${shot.name}.png`);
  tryRun(["xcrun", "simctl", "io", shot.udid, "screenshot", file], { limit: minute });
}

interface PlayOptions {
  udid: string;
  app: string;
}

async function play(options: PlayOptions): Promise<void> {
  const { udid, app } = options;
  tryRun(["xcrun", "simctl", "boot", udid], { limit: 3 * minute });
  run(["xcrun", "simctl", "bootstatus", udid], { limit: 5 * minute });
  run(["xcrun", "simctl", "install", udid, app], { limit: 3 * minute });
  const plist = path.join(app, "Info.plist");
  const id = run(["plutil", "-extract", "CFBundleIdentifier", "raw", plist], {
    limit: minute,
  }).trim();
  run(["xcrun", "simctl", "launch", udid, id], {
    limit: 3 * minute,
    env: {
      SIMCTL_CHILD_DYLD_INSERT_LIBRARIES: library,
      SIMCTL_CHILD_PLAY_CHECK_LOG: log,
      SIMCTL_CHILD_PLAY_CHECK_SCRIPT: path.join(iosDir, "../../e2e/video-in-app/play-video.js"),
    },
  });
  await watch(udid);
}

async function watch(udid: string): Promise<void> {
  const end = Date.now() + 6 * minute;
  await waitFor("played", { end });
  takeScreenshot({ udid, name: "played" });
  await waitFor("broken", { end });
  takeScreenshot({ udid, name: "broken" });
}

async function main(): Promise<void> {
  const [first, second] = process.argv.slice(2);
  mkdirSync(out, { recursive: true });
  if (first === "--library") return buildLibrary();
  if (!first || !second) {
    console.error("Usage: node apps/ios/scripts/play-video.ts <simulator id> <Justus.app>");
    process.exit(2);
  }
  if (first === "--launched") await watch(second);
  else await launchAndWatch({ udid: first, app: second });
  judge();
}

async function launchAndWatch(options: PlayOptions): Promise<void> {
  writeFileSync(log, "");
  try {
    if (!existsSync(library)) buildLibrary();
    await play(options);
  } catch (error: unknown) {
    console.error(String(error));
  }
}

function judge(): void {
  console.log(readFileSync(log, "utf8"));
  const wrong = wanted.filter(([name, isGood]) => !isGood(saidOf(name) ?? ""));
  for (const [name] of wrong) {
    console.error(`FAIL: ${name}:`, saidOf(name) ?? "the app never said it");
  }
  process.exit(wrong.length === 0 ? 0 : 1);
}

void main();

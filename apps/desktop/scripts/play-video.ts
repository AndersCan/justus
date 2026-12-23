#!/usr/bin/env node
/**
 * Plays a video in the built app's own web view (`node scripts/build.ts` first). Only the web
 * assets are a copy, with a script and clips added. Needs ffmpeg and sudo to slow the network; on
 * Linux also xdotool, on macOS the right for `osascript` to press. On a Mac the network is slowed
 * only in CI.
 *
 * Usage: node apps/desktop/scripts/play-video.ts <plays|plays-silence|no-codecs|refuses-to-add|adds>
 */
import { spawn } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { copyText } from "../../../e2e/copy.ts";
import { writeClipToShrink, writeLongClip } from "../../../e2e/video-in-app/long-clip.ts";
import { restoreNetwork, slowNetwork } from "../../../e2e/video-in-app/slow-network.ts";
import { endApp } from "./end-app.ts";
import { system } from "./play-video-system.ts";

const root = path.resolve(import.meta.dirname, "../../..");
const fixtures = path.join(root, "e2e/fixtures/video");
const scripts = path.join(root, "e2e/video-in-app");
/** Screenshots and logs. */
const results = path.join(root, "test-results/desktop-video");
const timeoutMs = 240_000;

/** What the page must say for a case to pass. */
interface Case {
  add: "upload" | "pick" | "shrink";
  /** The clip has a sound track that says nothing. */
  isSilent?: boolean;
  /** The jump must go to a part that is not there yet. */
  isSlowed?: boolean;
  isPassed(said: string): boolean;
  isFailed(said: string): boolean;
}

/** Each case by its name on the command line. */
const cases: Record<string, Case> = {
  // A finished video of four minutes plays, and goes on after a jump.
  plays: { add: "upload", isSlowed: true, isPassed: isPlayed, isFailed: () => false },
  // The same video with a silent sound track: the page must not hear anything, or "plays" proves nothing.
  "plays-silence": {
    add: "upload",
    isSilent: true,
    isSlowed: true,
    isPassed: isPlayedUnheard,
    isFailed: () => false,
  },
  // The viewer names the software to install.
  "no-codecs": {
    add: "upload",
    isPassed: (said) => said.includes(copyText("lightbox.video_linux")),
    isFailed: (said) => said.startsWith("done "),
  },
  // The web view has no file storage to shrink a video in, so the app offers photos only.
  "refuses-to-add": {
    add: "pick",
    isPassed: (said) => said === "refused, offered image/*",
    isFailed: (said) => said === "taken",
  },
  // The app takes a picked video, its web view shrinks it, and the result plays and goes on after a jump.
  adds: { add: "shrink", isSlowed: true, isPassed: isPlayed, isFailed: () => false },
};

interface PlayFacts {
  width: number;
  height: number;
  colours: number;
  sound: "heard" | "listed only" | "none";
  part: string;
  wasBuffered: boolean;
}

/** The picture has its size and its colours, the clip's tone is heard, and the jump needed bytes that were not fetched yet. */
function isPlayed(said: string): boolean {
  return isPlayedWith(said, { sound: "heard" });
}

function isPlayedUnheard(said: string): boolean {
  return isPlayedWith(said, { sound: "listed only" });
}

function isPlayedWith(said: string, options: Pick<PlayFacts, "sound">): boolean {
  if (!said.startsWith("done ")) return false;
  const facts: PlayFacts = JSON.parse(said.slice("done ".length));
  const isPicture = facts.width === 1280 && facts.height === 720 && facts.colours > 8;
  return (
    isPicture && facts.sound === options.sound && facts.part === "206 1000" && !facts.wasBuffered
  );
}

interface CopyOptions {
  add: Case["add"];
  isSilent?: boolean;
  port: number;
}

/** The app's resources, with the test's files among the web assets. */
function copyResources(folder: string, options: CopyOptions): string {
  const from = system.resources;
  const copy = path.join(folder, "resources");
  const web = path.join(copy, "WebAssets");
  mkdirSync(copy);
  const linked = readdirSync(from).filter((entry) => entry !== "WebAssets");
  for (const name of linked) {
    symlinkSync(path.join(from, name), path.join(copy, name));
  }
  cpSync(path.join(from, "WebAssets"), web, { recursive: true });
  const writeClip = options.add === "shrink" ? writeClipToShrink : writeLongClip;
  writeClip({ folder: web, seed: 1, isSilent: options.isSilent });
  copyFileSync(path.join(fixtures, "poster.jpg"), path.join(web, "poster.jpg"));
  const parts = ["play-video.js", "desktop-page.js"].map((name) =>
    readFileSync(path.join(scripts, name), "utf8"),
  );
  const words = {
    refusal: copyText("video_add.not_on_this_computer"),
    added: copyText("video_add.added"),
  };
  const settings = JSON.stringify({ ...options, ...words });
  writeFileSync(
    path.join(web, "video-check.js"),
    [`window.videoCheckOptions = ${settings};`, ...parts].join("\n"),
  );
  const index = path.join(web, "index.html");
  const html = readFileSync(index, "utf8");
  writeFileSync(index, html.replace("</body>", '<script src="/video-check.js"></script></body>'));
  return copy;
}

/** A real press where the page asks for it: a web view may start sound only after one. */
function press(pid: number | undefined, options: { at: string }): void {
  const [x = 0, y = 0, pageHeight = 0] = options.at.split(" ").map(Number);
  if (pid === undefined) return;
  system.press(pid, { x, y, pageHeight });
}

/** Does all of these in turn, also when one fails, and answers what went wrong. */
async function doAll(steps: (() => unknown)[]): Promise<string[]> {
  const problems: string[] = [];
  for (const step of steps) {
    try {
      await step();
    } catch (thrown: unknown) {
      problems.push(String(thrown));
    }
  }
  return problems;
}

interface Run {
  name: string;
  folder: string;
  startedAt: Date;
}

/** The last lines that match, cut to a readable length. */
function lastLines(log: string, options: { matching: RegExp }): string {
  const matching = log.split("\n").filter((line) => options.matching.test(line));
  const cut = matching.slice(-40).map((line) => line.slice(0, 300));
  return cut.join("\n");
}

/** Keeps the backend's log whole beside the screenshots, and prints its end without the search for phones. */
function keepBackendLog(options: Run): void {
  const { name, folder } = options;
  const log = readFileSync(path.join(folder, "storage/backend.log"), "utf8");
  writeFileSync(path.join(results, `${name}-backend.log`), log);
  const shown = lastLines(log, { matching: /^(?!\[p2p\] lookup)/ });
  console.error(`--- backend.log\n${shown}`);
}

/** The same for what the system noted about the web view; there only the lines with a fault are printed. */
function keepWebViewLog(options: Run): void {
  const { name, startedAt } = options;
  const log = system.readLog?.(startedAt);
  if (log === undefined) return;
  writeFileSync(path.join(results, `${name}-web-view.log`), log);
  const shown = lastLines(log, { matching: /error|fail|denied/i });
  console.error(`--- web view, lines with a fault\n${shown}`);
}

/** Calls `hear` with each message of the page, until the test ends. */
async function listen(hear: (said: string) => void): Promise<number> {
  const server = createServer((request, response) => {
    response.writeHead(204).end();
    hear(decodeURIComponent((request.url ?? "").slice("/?".length)));
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  server.unref();
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("the server has no port");
  return address.port;
}

async function run(name: string, wanted: Case): Promise<void> {
  const folder = mkdtempSync(path.join(tmpdir(), "justus-play-video-"));
  mkdirSync(results, { recursive: true });
  const ended = Promise.withResolvers<string>();
  let presses = 0;
  let lastSaid = "nothing";
  function answer(said: string): void {
    lastSaid = said;
    if (wanted.isSlowed && /^(upload|added) /.test(said)) slowNetwork();
    if (said.startsWith("press ")) {
      presses += 1;
      press(app.pid, { at: said.slice("press ".length) });
    }
    // A person presses play once.
    if (presses > 1) {
      ended.resolve("the first press on play did nothing");
      return;
    }
    if (wanted.isPassed(said)) {
      ended.resolve("");
    } else if (wanted.isFailed(said) || /^(done|error) /.test(said)) {
      ended.resolve(`the page said: ${said}`);
    }
  }
  const port = await listen((text) => {
    const said = text.replaceAll("\n", " ");
    console.log(new Date().toISOString(), "page:", said);
    try {
      answer(said);
    } catch (thrown: unknown) {
      ended.resolve(String(thrown));
    }
  });
  const resources = copyResources(folder, { add: wanted.add, isSilent: wanted.isSilent, port });
  const args = ["--storage", path.join(folder, "storage"), "--resources", resources];
  // The web view keeps "the first screens were seen", so each run is a new person.
  const { host, env, forget } = system.asNewPerson(folder);
  const thisRun = { name, folder, startedAt: new Date() };
  // A group of its own, so that the app's helpers end with it.
  const app = spawn(host, args, { stdio: "inherit", env, detached: true });
  app.on("error", (error) => ended.resolve(String(error)));
  app.on("exit", (code, signal) => ended.resolve(`the app ended: ${code}, ${signal}`));
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => ended.resolve(`stopped by ${signal}`));
  }
  const timer = setTimeout(
    () => ended.resolve(`nothing after ${timeoutMs} ms, the page last said: ${lastSaid}`),
    timeoutMs,
  );
  const problem = await ended.promise;
  clearTimeout(timer);
  const steps = [
    () => system.takeScreenshot(path.join(results, `${name}.png`)),
    () => endApp(app),
    restoreNetwork,
    () => problem && keepBackendLog(thisRun),
    () => problem && keepWebViewLog(thisRun),
    () => rmSync(folder, { recursive: true, force: true }),
    forget,
  ];
  const problems = [problem, ...(await doAll(steps))].filter(Boolean);
  if (problems.length > 0) {
    const all = problems.join("; ");
    console.error(`FAIL: ${name}: ${all}`);
    process.exit(1);
  }
  console.log(`ok: ${name}, times play was pressed: ${presses}`);
}

async function main(): Promise<void> {
  const [name = ""] = process.argv.slice(2);
  const wanted = cases[name];
  if (!wanted) {
    console.error("Name a case:", Object.keys(cases).join(", "));
    process.exit(2);
  }
  await run(name, wanted);
}

void main();

#!/usr/bin/env node
/**
 * Plays a video in the built Linux app's own web view (`node scripts/build.ts` first). Only the web
 * assets are a copy, with a script and clips added. Needs ffmpeg, xdotool, and sudo for `tc`.
 *
 * Usage: node apps/desktop/scripts/play-video.ts <plays|no-codecs|refuses-to-add>
 */
import { execFileSync, spawn } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { copyText } from "../../../e2e/copy.ts";
import { tool } from "../../../e2e/video-encoder/clips.ts";
import { writeLongClip } from "../../../e2e/video-in-app/long-clip.ts";

const root = path.resolve(import.meta.dirname, "../../..");
const fixtures = path.join(root, "e2e/fixtures/video");
const scripts = path.join(root, "e2e/video-in-app");
const built = path.join(root, `apps/desktop/dist/justus-linux-${process.arch}`);
const screenshots = path.join(root, "test-results/desktop-video");
const timeoutMs = 120_000;

/** What the page must say for a case to pass. */
interface Case {
  add: "upload" | "pick";
  isPassed(said: string): boolean;
  isFailed(said: string): boolean;
}

/** Each case by its name on the command line. */
const cases: Record<string, Case> = {
  // A finished video of four minutes plays, and goes on after a jump.
  plays: { add: "upload", isPassed: isPlayed, isFailed: () => false },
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
};

interface PlayFacts {
  width: number;
  height: number;
  colours: number;
  sound: boolean;
  part: string;
  wasBuffered: boolean;
}

/** The picture has its size and its colours, sound is there, and the jump needed bytes that were not fetched yet. */
function isPlayed(said: string): boolean {
  if (!said.startsWith("done ")) return false;
  const facts: PlayFacts = JSON.parse(said.slice("done ".length));
  const isPicture = facts.width === 1280 && facts.height === 720 && facts.colours > 8;
  return isPicture && facts.sound && facts.part === "206 1000" && !facts.wasBuffered;
}

interface CopyOptions {
  add: Case["add"];
  port: number;
}

/** The app's resources, with the test's files among the web assets. */
function copyResources(folder: string, options: CopyOptions): string {
  const from = path.join(built, "resources");
  const copy = path.join(folder, "resources");
  const web = path.join(copy, "WebAssets");
  mkdirSync(copy);
  for (const name of ["bare", "desktop.bundle", "node_modules", "justus.png"]) {
    symlinkSync(path.join(from, name), path.join(copy, name));
  }
  cpSync(path.join(from, "WebAssets"), web, { recursive: true });
  writeLongClip({ folder: web, seed: 1 });
  copyFileSync(path.join(fixtures, "poster.jpg"), path.join(web, "poster.jpg"));
  const parts = ["play-video.js", "desktop-page.js"].map((name) =>
    readFileSync(path.join(scripts, name), "utf8"),
  );
  const settings = `window.videoCheckOptions = ${JSON.stringify({ ...options, refusal: copyText("video_add.not_on_this_computer") })};`;
  writeFileSync(path.join(web, "video-check.js"), [settings, ...parts].join("\n"));
  const index = path.join(web, "index.html");
  const html = readFileSync(index, "utf8");
  writeFileSync(index, html.replace("</body>", '<script src="/video-check.js"></script></body>'));
  return copy;
}

/** Slows this computer's own network, since the web view otherwise has the whole video before the jump. */
function slowNetwork(): void {
  const limit = "tc qdisc replace dev lo root tbf rate 20mbit burst 128kb latency 100ms".split(" ");
  execFileSync("sudo", limit, { stdio: "inherit" });
}

function restoreNetwork(): void {
  execFileSync("sudo", ["tc", "qdisc", "del", "dev", "lo", "root"], { stdio: "inherit" });
}

/** A real press at a place in the app's window: the web view starts sound only after one. */
function press(at: string): void {
  const [x = "", y = ""] = at.split(" ").map((part) => String(Math.round(Number(part))));
  const find = ["search", "--onlyvisible", "--name", "^Justus$"];
  execFileSync("xdotool", [...find, "mousemove", "--window", "%1", x, y, "click", "1"]);
}

/** What is on the screen now, kept as proof. */
function takeScreenshot(name: string): void {
  mkdirSync(screenshots, { recursive: true });
  const grab = ["-f", "x11grab", "-i", process.env.DISPLAY ?? "", "-frames:v", "1"];
  const file = path.join(screenshots, `${name}.png`);
  execFileSync(tool("ffmpeg"), ["-v", "error", "-y", ...grab, file], { stdio: "inherit" });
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
  const ended = Promise.withResolvers<string>();
  let isSlow = false;
  const port = await listen((said) => {
    console.log("page:", said.replaceAll("\n", " "));
    if (name === "plays" && said.startsWith("upload ")) {
      slowNetwork();
      isSlow = true;
    }
    if (said.startsWith("press ")) {
      press(said.slice("press ".length));
    }
    if (wanted.isPassed(said)) {
      ended.resolve("");
    } else if (wanted.isFailed(said) || /^(done|error) /.test(said)) {
      ended.resolve(`the page said: ${said}`);
    }
  });
  const resources = copyResources(folder, { add: wanted.add, port });
  const args = ["--storage", path.join(folder, "storage"), "--resources", resources];
  // The web view keeps "the first screens were seen" for this person, so each run is a new person.
  const env = {
    ...process.env,
    XDG_DATA_HOME: path.join(folder, "data"),
    XDG_CACHE_HOME: path.join(folder, "cache"),
    GST_DEBUG: "webkitwebsrc:5,downloadbuffer:5,webkitmediaplayer:4,queue2:4",
    GST_DEBUG_NO_COLOR: "1",
    GST_DEBUG_FILE: path.join(screenshots, `gst-${name}.log`),
  };
  mkdirSync(screenshots, { recursive: true });
  const app = spawn(path.join(built, "bin/justus"), args, { stdio: "inherit", env });
  const timer = setTimeout(() => ended.resolve(`nothing after ${timeoutMs} ms`), timeoutMs);
  const problem = await ended.promise;
  clearTimeout(timer);
  if (isSlow) {
    restoreNetwork();
  }
  takeScreenshot(name);
  app.kill("SIGKILL");
  rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  if (problem) {
    console.error(`FAIL: ${name}: ${problem}`);
    process.exit(1);
  }
  console.log(`ok: ${name}`);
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

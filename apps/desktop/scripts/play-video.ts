#!/usr/bin/env node
/**
 * Plays a video in the built desktop app's own web view (`node scripts/build.ts` first).
 *
 * The app is the built one. Only its web assets are a copy, with a script and the clips added. The
 * backend, the page, the policy it is served with and the web view are what a person gets.
 *
 * Usage: node apps/desktop/scripts/play-video.ts <case>
 *   plays      a finished video of four minutes plays, and goes on after a jump
 *   no-codecs  the viewer names the software to install
 *   add        the app shrinks a picked video itself and plays it, or says why it cannot
 *
 * Needs ffmpeg, and on Linux xdotool, since the web view starts sound only after a real press.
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
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { copyText } from "../../../e2e/copy.ts";
import { writeFullHdClip, writeLongClip } from "../../../e2e/video-in-app/long-clip.ts";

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

const never = () => false;
const cases: Record<string, Case> = {
  plays: { add: "upload", isPassed: isPlayed, isFailed: never },
  "no-codecs": {
    add: "upload",
    isPassed: (said) => said.includes(copyText("lightbox.video_linux")),
    isFailed: (said) => said.startsWith("done "),
  },
  add: {
    add: "pick",
    isPassed: (said) =>
      said.startsWith("done ") || said.includes(copyText("video_add.cannot_encode")),
    isFailed: (said) => said.startsWith("row ") && said.includes("Not added"),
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

/** The app's resources, with the test's files among the web assets. */
function copyResources(folder: string, options: { add: Case["add"]; port: number }): string {
  const from = path.join(built, "resources");
  const to = path.join(folder, "resources");
  const web = path.join(to, "WebAssets");
  mkdirSync(to);
  for (const name of ["bare", "desktop.bundle", "node_modules", "justus.png"]) {
    symlinkSync(path.join(from, name), path.join(to, name));
  }
  cpSync(path.join(from, "WebAssets"), web, { recursive: true });
  const write = options.add === "upload" ? writeLongClip : writeFullHdClip;
  write(web);
  copyFileSync(path.join(fixtures, "poster.jpg"), path.join(web, "poster.jpg"));
  const parts = ["play-video.js", "desktop-page.js"].map((name) =>
    readFileSync(path.join(scripts, name), "utf8"),
  );
  const settings = `window.videoCheckOptions = ${JSON.stringify(options)};`;
  writeFileSync(path.join(web, "video-check.js"), [settings, ...parts].join("\n"));
  const index = path.join(web, "index.html");
  const html = readFileSync(index, "utf8");
  writeFileSync(index, html.replace("</body>", '<script src="/video-check.js"></script></body>'));
  return to;
}

/** A real press at a place in the app's window. */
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
  execFileSync("ffmpeg", ["-v", "error", "-y", ...grab, file], { stdio: "inherit" });
}

/** Calls `hear` with each message of the page, until the test ends. */
async function listen(hear: (said: string) => void): Promise<number> {
  const server = createServer((request, response) => {
    hear(decodeURIComponent((request.url ?? "").slice("/?".length)));
    response.writeHead(204).end();
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  server.unref();
  return (server.address() as AddressInfo).port;
}

async function run(name: string, wanted: Case): Promise<void> {
  const folder = mkdtempSync(path.join(tmpdir(), "justus-play-video-"));
  const ended = Promise.withResolvers<string>();
  const port = await listen((said) => {
    console.log(`page: ${said.replaceAll("\n", " ")}`);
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
  const app = spawn(path.join(built, "bin/justus"), args, { stdio: "inherit" });
  const timer = setTimeout(() => ended.resolve(`nothing after ${timeoutMs} ms`), timeoutMs);
  const problem = await ended.promise;
  clearTimeout(timer);
  takeScreenshot(name);
  app.kill("SIGKILL");
  rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  if (problem) {
    console.error(`FAIL: ${name}: ${problem}`);
    process.exit(1);
  }
  console.log(`ok: ${name}`);
}

const [name = ""] = process.argv.slice(2);
const wanted = cases[name];
if (!wanted) {
  console.error(`Name a case: ${Object.keys(cases).join(", ")}`);
  process.exit(2);
}
await run(name, wanted);

// One-off control: plays a plain clip in a bare web view on a booted simulator, and logs what the page says.
import { execFile } from "node:child_process";
import {
  cpSync,
  createReadStream,
  appendFileSync,
  mkdirSync,
  readFileSync,
  statSync,
} from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { Transform } from "node:stream";
import { promisify } from "node:util";

const here = import.meta.dirname;
const [udid = "", log = ""] = process.argv.slice(2);
const clip = path.join(here, "clip.mp4");
const started = Date.now();
const say = (text: string): void =>
  appendFileSync(log, `${((Date.now() - started) / 1000).toFixed(1)} ${text}\n`);

const server = createServer((request, response) => {
  if (request.method === "POST") {
    let body = "";
    request.on("data", (part) => (body += part));
    request.on("end", () => {
      say(body);
      response.end();
      if (body === "end") setTimeout(() => process.exit(0), 500);
    });
    return;
  }
  if (request.url === "/") {
    response.setHeader("content-type", "text/html");
    response.end(readFileSync(path.join(here, "page.html")));
    return;
  }
  if (request.url !== "/clip.mp4") {
    response.writeHead(404).end();
    return;
  }
  const { size } = statSync(clip);
  const [, from = "0", to = ""] = /bytes=(\d+)-(\d*)/.exec(request.headers.range ?? "") ?? [];
  const start = Number(from);
  const end = to ? Math.min(Number(to), size - 1) : size - 1;
  say(`GET ${request.headers.range ?? "whole"} of ${size}`);
  response.writeHead(request.headers.range ? 206 : 200, {
    "accept-ranges": "bytes",
    "content-type": "video/mp4",
    "content-length": end - start + 1,
    ...(request.headers.range && { "content-range": `bytes ${start}-${end}/${size}` }),
  });
  // Slow, so that the jump lands on bytes that are not there yet.
  const slow = new Transform({
    transform: (part, _encoding, next) => void setTimeout(() => next(null, part), 100),
  });
  createReadStream(clip, { start, end, highWaterMark: 4096 }).pipe(slow).pipe(response);
});

/** Does not block, so the page is served while a slow command still runs. */
async function run(limit: number, ...command: string[]): Promise<string> {
  const [name = "", ...args] = command;
  const { stdout } = await promisify(execFile)(name, args, {
    timeout: limit * 1000,
    killSignal: "SIGKILL",
  });
  return stdout.trim();
}

async function start(): Promise<void> {
  const app = path.join(path.dirname(log), "PlainVideo.app");
  mkdirSync(app, { recursive: true });
  cpSync(path.join(here, "Info.plist"), path.join(app, "Info.plist"));
  const sdk = await run(60, "xcrun", "--sdk", "iphonesimulator", "--show-sdk-path");
  const target = ["-target", "arm64-apple-ios16.4-simulator", "-sdk", sdk, "-parse-as-library"];
  const files = [path.join(here, "App.swift"), "-o", path.join(app, "PlainVideo")];
  await run(240, "xcrun", "swiftc", ...target, ...files);
  say("built");
  await run(150, "xcrun", "simctl", "install", udid, app);
  say("installed");
  say(await run(150, "xcrun", "simctl", "launch", udid, "test.plain-video"));
}

server.listen(8123, "127.0.0.1", () => {
  say("server up");
  if (udid === "none") return;
  start().catch((error: unknown) => {
    say(`error ${String(error)}`);
    process.exit(1);
  });
});

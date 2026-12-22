import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

/**
 * The real app and the real worklet with its sample album, videos switched on in both.
 */
const ROOT = path.resolve(import.meta.dirname, "../../..");
const PORT = 8097;
const DATA = path.join(ROOT, "test-results/video-app-data");
const FOLDERS = ["storage", "cache", "inbox"];
const WEB = path.join(ROOT, "test-results/video-app");
const WORKLET = path.join(ROOT, "apps/backend/dist/main.core.gen.js");
/** Beside the worklet it is made from, which itself stays switched off. */
const WORKLET_WITH_VIDEOS = path.join(ROOT, "apps/backend/dist/main.core.videos.gen.js");

main();

function main(): void {
  rmSync(DATA, { recursive: true, force: true });
  for (const name of FOLDERS) {
    mkdirSync(path.join(DATA, name), { recursive: true });
  }
  build(["exec", "vp", "build", "--config", "e2e/video-encoder/app/vite.config.ts", "apps/web"]);
  build(["--filter", "@justus/backend", "run", "build"]);
  switchVideosOn();
  startWorklet();
}

function build(command: string[]): void {
  execFileSync("pnpm", command, { cwd: ROOT, stdio: "inherit" });
}

function switchVideosOn(): void {
  const code = readFileSync(WORKLET, "utf8");
  const switched = code.replace('VIDEO_SWITCH = "off"', 'VIDEO_SWITCH = "on"');
  if (switched === code) {
    throw new Error("the video switch is no longer off here: drop this step");
  }
  writeFileSync(WORKLET_WITH_VIDEOS, switched);
}

function startWorklet(): void {
  const require = createRequire(path.join(ROOT, "apps/backend/package.json"));
  const bare: string = require("bare-runtime")();
  const folders = FOLDERS.map((name) => `${name}=${DATA}/${name}`);
  const worklet = spawn(
    bare,
    [WORKLET_WITH_VIDEOS, "mode=dev", `webassets=${WEB}`, ...folders, `port=${PORT}`],
    { stdio: "inherit" },
  );
  worklet.on("exit", (code) => process.exit(code ?? 1));
  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    process.on(signal, () => {
      worklet.kill("SIGKILL");
      process.exit(0);
    });
  }
}

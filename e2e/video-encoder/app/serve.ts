import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

/**
 * The real app with videos switched on, served by the real worklet with its sample album. The specs
 * answer the upload of a video themselves.
 */
const ROOT = path.resolve(import.meta.dirname, "../../..");
const PORT = 8097;
const DATA = path.join(ROOT, "test-results/video-app-data");
const FOLDERS = ["storage", "cache", "inbox"];
const WEB = path.join(ROOT, "test-results/video-app");

main();

function main(): void {
  rmSync(DATA, { recursive: true, force: true });
  for (const name of FOLDERS) {
    mkdirSync(path.join(DATA, name), { recursive: true });
  }
  build(["exec", "vp", "build", "--config", "e2e/video-encoder/app/vite.config.ts", "apps/web"]);
  build(["--filter", "@justus/backend", "run", "build"]);
  startWorklet();
}

function build(command: string[]): void {
  execFileSync("pnpm", command, { cwd: ROOT, stdio: "inherit" });
}

function startWorklet(): void {
  const require = createRequire(path.join(ROOT, "apps/backend/package.json"));
  const bare: string = require("bare-runtime")();
  const bundle = path.join(ROOT, "apps/backend/dist/main.core.gen.js");
  const folders = FOLDERS.map((name) => `${name}=${DATA}/${name}`);
  const worklet = spawn(
    bare,
    [bundle, "mode=dev", `webassets=${WEB}`, ...folders, `port=${PORT}`],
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

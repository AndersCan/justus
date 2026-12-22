import { spawn, execSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ensurePortFree, isPortInUse, portHeldBy } from "../apps/backend/scripts/port-utils.ts";

/**
 * Boots the real Justus stack for Playwright: the Bare worklet serves the built web app on the same origin (auth off in dev) and answers the protocol there, with fresh storage so the gallery seeds 3 photos. Usage: node scripts/e2e-server.ts (SIGTERM cleans up).
 */

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const require = createRequire(join(root, "apps/backend/package.json"));
const bareExecutable: string = require("bare-runtime")();
const e2eDir = join(root, ".dev-e2e");
const storageDir = join(e2eDir, "storage");
const cacheDir = join(e2eDir, "cache");
const inboxDir = join(e2eDir, "inbox");
const webDist = join(root, "apps/web/dist");
const workletBundle = join(root, "apps/backend/dist/main.core.gen.js");
// Not the dev port (8080): a leftover dev tab reconnects to whatever worklet
// holds 8080 and steals the single protocol socket from the test page.
const PORT = Number(process.env.JUSTUS_E2E_PORT ?? 8090);
// A second worklet with no sample album, for the first-run specs: a phone that has an album skips the intro.
const EMPTY_PORT = PORT + 1;
const emptyDir = join(e2eDir, "empty");

function log(message: string): void {
  console.log(`[justus:e2e] ${message}`);
}

interface BuildOptions {
  command: string;
  cwd: string;
}

function build(what: string, options: BuildOptions): void {
  const { command, cwd } = options;
  log(`building ${what}...`);
  execSync(command, { cwd, stdio: "inherit" });
}

interface WaitForPortOptions {
  timeoutMs: number;
}

async function waitForPort(port: number, options: WaitForPortOptions): Promise<boolean> {
  const { timeoutMs } = options;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await isPortInUse(port)) return true;
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

async function main(): Promise<void> {
  rmSync(e2eDir, { recursive: true, force: true });
  mkdirSync(e2eDir, { recursive: true });
  mkdirSync(storageDir, { recursive: true });
  mkdirSync(cacheDir, { recursive: true });
  mkdirSync(inboxDir, { recursive: true });

  await ensurePortFree({
    port: PORT,
    bundlePattern: /\/apps\/backend\/dist\/main\.core\.gen\.js/,
    log,
  });

  await ensurePortFree({
    port: EMPTY_PORT,
    bundlePattern: /\/apps\/backend\/dist\/main\.core\.gen\.js/,
    log,
  });
  mkdirSync(join(emptyDir, "storage"), { recursive: true });
  mkdirSync(join(emptyDir, "cache"), { recursive: true });
  mkdirSync(join(emptyDir, "inbox"), { recursive: true });

  build("web app", { command: "pnpm --filter @justus/web run build", cwd: root });
  build("backend worklet", { command: "pnpm --filter @justus/backend run build", cwd: root });

  const stderrLog: string[] = [];
  const bare = spawn(
    bareExecutable,
    [
      workletBundle,
      "mode=dev",
      `webassets=${webDist}`,
      `storage=${storageDir}`,
      `cache=${cacheDir}`,
      `inbox=${inboxDir}`,
      `port=${PORT}`,
    ],
    { stdio: ["inherit", "inherit", "pipe"] },
  );
  const empty = spawn(
    bareExecutable,
    [
      workletBundle,
      "mode=dev",
      "seed=off",
      `webassets=${webDist}`,
      `storage=${join(emptyDir, "storage")}`,
      `cache=${join(emptyDir, "cache")}`,
      `inbox=${join(emptyDir, "inbox")}`,
      `port=${EMPTY_PORT}`,
    ],
    { stdio: ["inherit", "inherit", "inherit"] },
  );
  empty.on("exit", (code) => {
    log(`empty worklet exited (code=${code}); shutting down.`);
    bare.kill("SIGKILL");
    process.exit(code ?? 0);
  });
  bare.stderr.on("data", (chunk) => {
    const text = chunk.toString();
    process.stderr.write(text);
    stderrLog.push(text);
  });
  bare.on("exit", (code) => {
    const stderr = stderrLog.join("");
    if (code !== 0 && /CANNOT_LOAD|cannot open shared object|libatomic/i.test(stderr)) {
      log(
        "worklet failed to load a native addon. If you see " +
          '"libatomic.so.1: cannot open shared object file", install it: ' +
          "`sudo apt-get install -y libatomic1` (Debian/Ubuntu) and rerun " +
          "`pnpm test:e2e`. See README → Development → System dependencies.",
      );
    }
    log(`worklet exited (code=${code}); shutting down.`);
    process.exit(code ?? 0);
  });

  if (!(await waitForPort(EMPTY_PORT, { timeoutMs: 30_000 }))) {
    log(`ERROR: empty worklet did not bind port ${EMPTY_PORT} within 30s.`);
    bare.kill("SIGKILL");
    empty.kill("SIGKILL");
    process.exit(1);
  }
  if (!(await waitForPort(PORT, { timeoutMs: 30_000 }))) {
    log(`ERROR: worklet did not bind port ${PORT} within 30s.`);
    try {
      bare.kill("SIGKILL");
    } catch {
      // already gone
    }
    process.exit(1);
  }
  // The port could have been grabbed by a foreign process while we were
  // building/spawning — refuse to run against anything but our own worklet.
  if (!(await portHeldBy(PORT, /\/apps\/backend\/dist\/main\.core\.gen\.js/))) {
    log(`ERROR: port ${PORT} is bound by a foreign process — aborting.`);
    try {
      bare.kill("SIGKILL");
    } catch {
      // already gone
    }
    process.exit(1);
  }
  log(`worklet up on http://127.0.0.1:${PORT}/index.html`);

  const shutdown = () => {
    log("shutting down...");
    bare.kill("SIGKILL");
    empty.kill("SIGKILL");
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  // Hold the process (bare is a child; parent must not exit).
  process.stdin.resume();
}

void main().catch((error) => {
  console.error("[justus:e2e] Fatal error:", error);
  process.exit(1);
});

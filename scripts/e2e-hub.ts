#!/usr/bin/env node
/**
 * Multi-instance e2e hub orchestrator for justus (issue #18 — "each browser tab
 * is its own bare instance").
 *
 * Boots one local DHT bootstrap node plus N Bare worklet instances, each with
 * its own port + storage dir, all pointed at the DHT. Prints the registry JSON
 * (also written to `.dev-e2e-hub/registry.json`) for Playwright globalSetup to
 * map each worker → its own instance.
 *
 * Two modes:
 *   --plan   Print the plan (registry + spawn specs + cleanup) as JSON and exit.
 *            Pure: no ports opened, no processes spawned. Use it to inspect / CI.
 *   (default) Live mode — spawns the DHT + worklets. Requires the bare build,
 *            node, and (for the actual e2e run) Playwright browsers + peers.
 *
 * Usage:
 *   node scripts/e2e-hub.ts --plan --count 3
 *   node scripts/e2e-hub.ts --count 3        # then run `playwright test`
 *
 * A worklet stopped with SIGKILL starts again on the same storage (a test restarting a phone), once its
 * "stays off" file is gone (a test that keeps a phone off for a while).
 *
 * SIGTERM/SIGINT tears every child down in reverse-boot order (instances first,
 * then the DHT) so no orphaned process survives.
 */

import { spawn, execSync, type ChildProcess, type ChildProcessByStdio } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import type { Readable } from "node:stream";
import {
  buildOrchestratorPlan,
  dhtPortIn,
  parseArgs,
  type OrchestratorPlan,
  type WorkletSpec,
} from "../e2e/hub/orchestrator.ts";
import { staysOffFile } from "../e2e/hub/registry-reader.ts";
import { ensurePortFree, isPortInUse, portHeldBy } from "../apps/backend/scripts/port-utils.ts";

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..");

const WORKLET_BUNDLE_PATTERN = /\/apps\/backend\/dist\/main\.core\.gen\.js/;
const DHT_SCRIPT_PATTERN = /\/apps\/backend\/scripts\/local-dht\.mjs/;

function log(message: string): void {
  console.log(`[justus:e2e-hub] ${message}`);
}

function printHelp() {
  console.log(`justus e2e hub orchestrator

Boots a local DHT + N bare worklet instances (issue #18).

Options:
  --plan                 Print the plan as JSON and exit (no processes).
  --count <n>            Number of worklet instances (default 2).
  --base-port <p>        First instance port (default 9000).
  --dht-port <p>         DHT bootstrap port (default 49737); another one when it is taken.
  --peer-protocol <i>=<n>  Instance i (0-based) announces peer protocol n (dev only).
  --slow-link <i>=<kbit/s> Instance i paces its bytes with all its peers to that rate (dev only).
  --storage-root <dir>   Parent dir for per-instance storage.
  --registry-file <f>    Where to write the registry JSON.
  -h, --help             Show this help.
`);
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

interface WaitForDhtReadyOptions {
  timeoutMs: number;
}

/** Resolves the port local-dht.ts prints once it is bound, undefined on exit or
 * timeout. It is another port than the one asked for when a test run beside this
 * one holds that. The DHT is UDP-only, so a TCP port probe never sees it, and a
 * UDP probe that binds the port would race the DHT for it (#200). */
function waitForDhtReady(
  child: ChildProcessByStdio<ChildProcess["stdin"], Readable, ChildProcess["stderr"]>,
  options: WaitForDhtReadyOptions,
): Promise<number | undefined> {
  const { timeoutMs } = options;
  return new Promise((resolveReady) => {
    let buffered = "";
    function done(port?: number) {
      clearTimeout(timer);
      resolveReady(port);
    }
    const timer = setTimeout(done, timeoutMs);
    child.stdout.on("data", (chunk) => {
      process.stdout.write(chunk);
      buffered += chunk;
      const port = dhtPortIn(buffered);
      if (port !== undefined) done(port);
    });
    child.once("exit", () => done());
  });
}

function buildStack() {
  log("building web app + backend worklet...");
  execSync("pnpm --filter @justus/web run build", { cwd: repoRoot, stdio: "inherit" });
  execSync("pnpm --filter @justus/backend run build", { cwd: repoRoot, stdio: "inherit" });
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }

  let plan = buildOrchestratorPlan(opts);

  if (opts.plan) {
    process.stdout.write(
      JSON.stringify(
        { registry: plan.registry, boot: plan.boot, spawn: plan.plan, cleanup: plan.cleanup },
        null,
        2,
      ) + "\n",
    );
    return;
  }

  // ---- live mode ----
  const bareExecutable: string = require("bare-runtime")();

  // Fresh storage each run; clean the registry file location.
  rmSync(opts.storageRoot, { recursive: true, force: true });
  mkdirSync(opts.storageRoot, { recursive: true });

  // Only THIS script's own stale worklets / DHT get killed — a foreign process
  // holding a port fails loudly instead of being silently murdered.
  await ensurePortFree({ port: opts.dhtPort, bundlePattern: DHT_SCRIPT_PATTERN, log });
  for (const w of plan.plan.worklets) {
    await ensurePortFree({ port: w.port, bundlePattern: WORKLET_BUNDLE_PATTERN, log });
    mkdirSync(resolve(w.storageDir, "cache"), { recursive: true });
    mkdirSync(resolve(w.storageDir, "inbox"), { recursive: true });
  }

  buildStack();

  // Spawn the DHT first.
  const children = new Map<string, ChildProcess>();
  // A worklet stopped with SIGKILL (a test restarting a phone) starts again on the same storage, with the
  // spool wiped as a closed app does. Any other exit stays down, so a crash is never hidden.
  function spawnWorklet(worklet: WorkletSpec): void {
    const child = spawn(bareExecutable, worklet.args, { stdio: "inherit" });
    children.set(worklet.id, child);
    const pid = child.pid ?? "unknown";
    log(`launched ${worklet.id} (pid=${pid}) on ${worklet.url}`);
    child.on("exit", (code, signal) => {
      if (shuttingDown) return;
      if (signal !== "SIGKILL") {
        log(`${worklet.id} exited (code=${code}, signal=${signal})`);
        return;
      }
      log(`${worklet.id} was stopped`);
      rmSync(resolve(worklet.storageDir, "cache", "photos"), { recursive: true, force: true });
      startAgain(worklet);
    });
  }
  function startAgain(worklet: WorkletSpec): void {
    if (shuttingDown) return;
    if (existsSync(staysOffFile(worklet))) {
      setTimeout(() => startAgain(worklet), 100);
      return;
    }
    log(`starting ${worklet.id} again on the same storage`);
    spawnWorklet(worklet);
  }
  const dht = spawn(plan.plan.dht.command, plan.plan.dht.args, {
    stdio: ["ignore", "pipe", "inherit"],
  });
  children.set("dht", dht);
  log("launched DHT");
  const dhtPort = await waitForDhtReady(dht, { timeoutMs: 15_000 });
  if (dhtPort === undefined) {
    log("ERROR: DHT did not start within 15s.");
    await shutdown(children, plan);
    process.exit(1);
  }
  if (dhtPort !== opts.dhtPort) {
    log(`port ${opts.dhtPort} is taken; the phones use the DHT on ${dhtPort}`);
    plan = buildOrchestratorPlan({ ...opts, dhtPort });
  }

  // Spawn each worklet, waiting for its port and confirming it is ours.
  for (const w of plan.plan.worklets) {
    spawnWorklet(w);
    if (!(await waitForPort(w.port, { timeoutMs: 30_000 }))) {
      log(`ERROR: ${w.id} did not bind port ${w.port} within 30s.`);
      await shutdown(children, plan);
      process.exit(1);
    }
    if (!(await portHeldBy(w.port, WORKLET_BUNDLE_PATTERN))) {
      log(`ERROR: port ${w.port} is bound by a foreign process — aborting.`);
      await shutdown(children, plan);
      process.exit(1);
    }
  }

  // Hand the registry to Playwright globalSetup.
  mkdirSync(resolve(plan.registryFile, ".."), { recursive: true });
  writeFileSync(plan.registryFile, JSON.stringify(plan.registry, null, 2));
  log(`hub up. registry -> ${plan.registryFile}`);
  process.stdout.write(JSON.stringify(plan.registry) + "\n");

  const shutdownHandler = () => void shutdown(children, plan);
  process.on("SIGINT", shutdownHandler);
  process.on("SIGTERM", shutdownHandler);
  // Hold the process (children are spawned; parent must not exit).
  process.stdin.resume();
}

let shuttingDown = false;

async function shutdown(
  children: Map<string, ChildProcess>,
  plan: OrchestratorPlan,
): Promise<void> {
  shuttingDown = true;
  log("shutting down...");
  // cleanup.order is reverse-boot: instances first, then the DHT.
  for (const id of plan.cleanup.order) {
    const child = children.get(id);
    if (!child) continue;
    try {
      child.kill("SIGTERM");
    } catch {
      // already gone
    }
    // Hard-kill after a grace period.
    const pid = child.pid;
    setTimeout(() => {
      try {
        if (pid != null) process.kill(pid, "SIGKILL");
      } catch {
        // already gone
      }
    }, 1200);
  }
  // Give SIGTERM a moment, then exit.
  setTimeout(() => process.exit(0), 1500);
}

void main().catch((error) => {
  console.error("[justus:e2e-hub] Fatal error:", error);
  process.exit(1);
});

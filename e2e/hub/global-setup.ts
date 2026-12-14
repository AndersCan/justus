/**
 * Playwright globalSetup for the justus multi-instance e2e hub (issue #18).
 *
 * Boots the hub (`scripts/e2e-hub.mjs` live mode) which spawns one local DHT +
 * N Bare worklet instances, then waits for `.dev-e2e-hub/registry.json` to
 * become ready. Records the spawned hub parent pid so `globalTeardown` can kill
 * it (and, via the hub's own SIGTERM handler, its DHT + worklet children).
 *
 * Requires: the bare build + `node` + (for the actual run) Playwright browsers
 * and peers. Not exercised by the fast `vp` checks — it is the e2e-p2p harness.
 */

import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { HUB_PID_FILE, registryPath, waitForRegistry } from "./registry-reader.ts";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..", "..");
const HUB_SCRIPT = resolve(repoRoot, "scripts", "e2e-hub.mjs");

type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };

function settle<T>(promise: Promise<T>): Promise<Settled<T>> {
  return promise.then(
    (value): Settled<T> => ({ ok: true, value }),
    (error: unknown): Settled<T> => ({ ok: false, error }),
  );
}

export default async function globalSetup(): Promise<void> {
  // four phones: an Admin, two who ask, and one handed the album twice
  const count = Number(process.env.JUSTUS_HUB_COUNT || 4);
  // Ports are overridable so concurrent runs (other checkouts, CI shards) don't collide.
  const ports = [
    ...(process.env.JUSTUS_HUB_DHT_PORT ? ["--dht-port", process.env.JUSTUS_HUB_DHT_PORT] : []),
    ...(process.env.JUSTUS_HUB_BASE_PORT ? ["--base-port", process.env.JUSTUS_HUB_BASE_PORT] : []),
  ];
  const child = spawn("node", [HUB_SCRIPT, "--count", String(count), ...ports], {
    stdio: "inherit",
  });

  const path = registryPath();
  const outcome = await settle(waitForRegistry(path, { timeoutMs: 120_000 }));
  if (!outcome.ok) {
    try {
      child.kill("SIGTERM");
    } catch {
      // already gone
    }
    throw outcome.error;
  }

  if (child.pid != null) {
    writeFileSync(HUB_PID_FILE, String(child.pid));
  }
}

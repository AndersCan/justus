/**
 * Pure orchestrator planning for the justus multi-instance e2e hub (issue #18):
 * each browser tab is its own bare instance. It turns the plan from plan.ts into
 * DHT and worklet spawn specs that scripts/e2e-hub.ts executes, and performs no
 * process or network work, so it is unit-testable.
 */

import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { buildCleanupPlan, planHub } from "./plan.ts";
import type { BootStep, CleanupPlan } from "./plan.ts";
import type { Registry } from "./registry.ts";

const here = dirname(fileURLToPath(import.meta.url));
// e2e/hub -> repo root
export const REPO_ROOT = resolve(here, "..", "..");

export interface OrchestratorDefaults {
  count: number;
  basePort: number;
  dhtPort: number;
  storageRoot: string;
  registryFile: string;
  plan?: boolean;
  help?: boolean;
}

export interface HubOptions extends OrchestratorDefaults {
  peerProtocols: Record<number, number>;
  /** `--slow-link <i>=<kbit/s>`: instance i's bytes with its peers are paced to that rate (dev only). */
  slowLinks: Record<number, number>;
}

export interface DhtSpec {
  id: string;
  type: "dht";
  runtime: "node";
  command: string;
  args: string[];
  port: number;
  bootstrap: string;
}

export interface WorkletSpec {
  id: string;
  type: "worklet";
  runtime: "bare";
  bundle: string;
  port: number;
  url: string;
  storageDir: string;
  bootstrap: string;
  args: string[];
}

export interface OrchestratorPlan {
  registry: Registry;
  boot: BootStep[];
  plan: { dht: DhtSpec; worklets: WorkletSpec[] };
  cleanup: CleanupPlan;
  registryFile: string;
}

export const DEFAULTS: OrchestratorDefaults = {
  count: 2,
  basePort: 9000,
  dhtPort: 49737,
  storageRoot: resolve(REPO_ROOT, ".dev-e2e-hub"),
  registryFile: resolve(REPO_ROOT, ".dev-e2e-hub", "registry.json"),
};

/** Parse CLI argv into normalized options (with validation). */
export function parseArgs(argv: string[]): HubOptions {
  const opts = { ...DEFAULTS, peerProtocols: {}, slowLinks: {} };
  const protocolFlags: string[] = [];
  const slowLinkFlags: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    switch (a) {
      case "--plan":
      case "--dry-run":
        opts.plan = true;
        break;
      case "--count":
        opts.count = Number(argv[++i]);
        break;
      case "--base-port":
        opts.basePort = Number(argv[++i]);
        break;
      case "--dht-port":
        opts.dhtPort = Number(argv[++i]);
        break;
      case "--storage-root":
        opts.storageRoot = argv[++i];
        break;
      case "--registry-file":
        opts.registryFile = argv[++i];
        break;
      case "--peer-protocol":
        protocolFlags.push(argv[++i]);
        break;
      case "--slow-link":
        slowLinkFlags.push(argv[++i]);
        break;
      case "--help":
      case "-h":
        opts.help = true;
        break;
      default:
        throw new Error(`unknown argument: ${a}`);
    }
  }
  if (!Number.isInteger(opts.count) || opts.count < 1) {
    throw new RangeError(`--count must be a positive integer, got ${opts.count}`);
  }
  if (!Number.isInteger(opts.basePort) || opts.basePort < 1 || opts.basePort > 65535) {
    throw new RangeError(`--base-port must be a TCP port (1-65535), got ${opts.basePort}`);
  }
  if (!Number.isInteger(opts.dhtPort) || opts.dhtPort < 1 || opts.dhtPort > 65535) {
    throw new RangeError(`--dht-port must be a TCP port (1-65535), got ${opts.dhtPort}`);
  }
  for (const v of protocolFlags) {
    const m = /^(\d+)=(\d+)$/.exec(String(v));
    const index = m ? Number(m[1]) : -1;
    const n = m ? Number(m[2]) : 0;
    if (!m || index >= opts.count || n < 1) {
      throw new RangeError(
        `--peer-protocol needs <index>=<n> with index < count and n a whole number >= 1, got "${v}"`,
      );
    }
    Object.assign(opts.peerProtocols, { [index]: n });
  }
  for (const entry of slowLinkFlags) {
    const match = /^(\d+)=(\d+)$/.exec(String(entry));
    const index = match ? Number(match[1]) : -1;
    const kbit = match ? Number(match[2]) : 0;
    const isValid = match !== null && index < opts.count && kbit >= 1;
    if (!isValid) {
      throw new RangeError(
        `--slow-link needs <index>=<kbit/s> with index < count and kbit/s a whole number >= 1, got "${entry}"`,
      );
    }
    Object.assign(opts.slowLinks, { [index]: kbit });
  }
  return opts;
}

/** The port in the line local-dht.ts prints once it is bound; undefined until that line is whole. */
export function dhtPortIn(output: string): number | undefined {
  const line = /local DHT bootstrap bound to \S+:(\d+)\n/.exec(output);
  return line ? Number(line[1]) : undefined;
}

/**
 * Build the full orchestrator plan: the registry, the boot order, the concrete
 * spawn specs for the DHT + each worklet, and the SIGTERM cleanup plan.
 */
export function buildOrchestratorPlan(options: Partial<HubOptions> = {}): OrchestratorPlan {
  const resolved = { ...DEFAULTS, ...options };

  const { registry, boot } = planHub({
    basePort: resolved.basePort,
    count: resolved.count,
    storageRoot: resolved.storageRoot,
    dht: { port: resolved.dhtPort },
  });

  const localDht = resolve(REPO_ROOT, "apps/backend/scripts/local-dht.ts");
  const workletBundle = resolve(REPO_ROOT, "apps/backend/dist/main.core.gen.js");
  const webDist = resolve(REPO_ROOT, "apps/web/dist");
  const bootstrap = registry.dht.bootstrap;

  const dht: DhtSpec = {
    id: "dht",
    type: "dht",
    runtime: "node",
    command: "node",
    args: [localDht, String(resolved.dhtPort)],
    port: resolved.dhtPort,
    bootstrap,
  };

  // All play phones but the last, which can be somebody's computer.
  const lastPhone = registry.instances.length - 2;
  const worklets: WorkletSpec[] = registry.instances.map((inst, index) => ({
    id: inst.id,
    type: "worklet",
    runtime: "bare",
    bundle: workletBundle,
    port: inst.port,
    url: inst.url,
    storageDir: inst.storageDir,
    bootstrap,
    /**
     * Mirrors apps/backend/scripts/e2e-server.ts: the Bare worklet takes
     * key=value args (`mode=dev` selects ekrooh's dev backend; config.ts reads
     * `webassets=`/`storage=`/`cache=`/`inbox=`/`port=`/`bootstrap=`). Each instance gets its own storage so
     * every browser tab is backed by a distinct bare instance.
     */
    args: [
      workletBundle,
      "mode=dev",
      // No sample album: a phone with an album skips the first-run intro the specs walk.
      "seed=off",
      `webassets=${webDist}`,
      `storage=${inst.storageDir}`,
      `cache=${resolve(inst.storageDir, "cache")}`,
      `inbox=${resolve(inst.storageDir, "inbox")}`,
      `downloads=${resolve(inst.storageDir, "downloads")}`,
      `port=${inst.port}`,
      // Hyperswarm wants host:port, not the registry's http:// URL (which never connects).
      `bootstrap=127.0.0.1:${resolved.dhtPort}`,
      ...(index <= lastPhone ? ["device=phone"] : []),
      ...(resolved.peerProtocols?.[index] ? [`protocol=${resolved.peerProtocols[index]}`] : []),
      ...(resolved.slowLinks?.[index] ? [`slowlink=${resolved.slowLinks[index]}`] : []),
    ],
  }));

  return {
    registry,
    boot,
    plan: { dht, worklets },
    cleanup: buildCleanupPlan({ boot }),
    registryFile: resolved.registryFile,
  };
}

/**
 * Pure planning for the justus multi-instance e2e hub (issue #18: each browser
 * tab is its own bare instance). Decides which steps boot in what order and what
 * teardown runs on SIGTERM. No sockets or processes are touched.
 */

import { buildRegistry } from "./registry.ts";
import type { Registry } from "./registry.ts";

export interface DhtOptions {
  port?: number;
  [key: string]: unknown;
}

export interface PlanHubOptions {
  basePort: number;
  count: number;
  storageRoot: string;
  dht?: DhtOptions;
  claimed?: Set<number> | number[];
}

export interface BootStep {
  id: string;
  type: "dht" | "worklet";
  port: number;
  dependsOn: string[];
  url?: string;
  storageDir?: string;
  bootstrap?: string;
}

export interface HubPlan {
  registry: Registry;
  boot: BootStep[];
}

export interface CleanupPlan {
  order: string[];
  ports: number[];
  storageDirs: string[];
}

/**
 * Plans one DHT plus N worklets on collision-free ports, avoiding `claimed`.
 * `boot` lists the DHT first, then each worklet with `dependsOn: ["dht"]`.
 */
export function planHub(options: PlanHubOptions): HubPlan {
  const { basePort, count, storageRoot, dht = {}, claimed } = options;
  const registry = buildRegistry({
    basePort,
    count,
    storageRoot,
    dhtPort: dht.port,
    dht,
    claimed,
  });

  const boot: BootStep[] = [
    {
      id: "dht",
      type: "dht",
      port: registry.dht.port,
      bootstrap: registry.dht.bootstrap,
      dependsOn: [],
    },
    ...registry.instances.map(
      (inst): BootStep => ({
        id: inst.id,
        type: "worklet",
        port: inst.port,
        url: inst.url,
        storageDir: inst.storageDir,
        bootstrap: registry.dht.bootstrap,
        dependsOn: ["dht"],
      }),
    ),
  ];

  return { registry, boot };
}

/**
 * Validate and return the boot order as a list of step ids. Throws if a step
 * depends on another step that boots later — the contract the orchestrator
 * relies on (DHT must be up before any worklet points at it).
 *
 * @returns ordered step ids
 */
export function bootOrder(plan: Pick<HubPlan, "boot">): string[] {
  const seen = new Set();
  for (const step of plan.boot) {
    for (const dep of step.dependsOn) {
      if (!seen.has(dep)) {
        throw new Error(`boot order violation: ${step.id} depends on ${dep}, which boots later`);
      }
    }
    seen.add(step.id);
  }
  return plan.boot.map((s) => s.id);
}

/**
 * Deterministic teardown plan for SIGTERM: shut the steps down in reverse boot
 * order (instances first, then the DHT) so no orphaned process survives.
 * `ports` / `storageDirs` let the orchestrator release resources even if a
 * spawned child already exited.
 *
 */
export function buildCleanupPlan(plan: Pick<HubPlan, "boot">): CleanupPlan {
  const shutdown = [...plan.boot].reverse();
  return {
    order: shutdown.map((s) => s.id),
    ports: plan.boot.map((s) => s.port),
    storageDirs: plan.boot.flatMap((s) =>
      s.type === "worklet" && s.storageDir !== undefined ? [s.storageDir] : [],
    ),
  };
}

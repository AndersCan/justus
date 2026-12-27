/**
 * Playwright-free reader for the justus multi-instance e2e hub registry
 * (issue #18 — "each browser tab is its own bare instance").
 *
 * `scripts/e2e-hub.ts` (live mode) writes `.dev-e2e-hub/registry.json` after
 * it boots the DHT + N worklets. Both the Playwright `globalSetup` (to confirm
 * the hub is up) and the test fixtures (to map each tab → its own instance URL)
 * read that file through this module.
 *
 * Kept free of any Playwright import so the resolution logic is unit-testable
 * under plain vitest (see registry-reader.test.ts) — no browsers, no DHT, no
 * peers required to exercise it.
 */

import { existsSync, readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
// e2e/hub -> repo root
export const REPO_ROOT = resolve(here, "..", "..");

/** Default registry location, matching `scripts/e2e-hub.ts` DEFAULTS. */
export const DEFAULT_REGISTRY_FILE = resolve(REPO_ROOT, ".dev-e2e-hub", "registry.json");
/** Where `globalSetup` records the spawned hub parent pid for `globalTeardown`. */
export const HUB_PID_FILE = resolve(REPO_ROOT, ".dev-e2e-hub", "hub.pid");

export interface HubInstance {
  id: string;
  port: number;
  url: string;
  storageDir: string;
}

/** While this file is there, the hub leaves a worklet that a test stopped off. Next to the storage, so the phone never sees it. */
export function staysOffFile(instance: Pick<HubInstance, "storageDir">): string {
  return `${instance.storageDir}.off`;
}

export interface Registry {
  dht: { port: number; bootstrap: string };
  instances: HubInstance[];
}

/** Resolve the registry path: explicit env override, else the default. */
export function registryPath(): string {
  return process.env.JUSTUS_HUB_REGISTRY || DEFAULT_REGISTRY_FILE;
}

interface ResolveInstanceByIdOptions {
  id: string;
}

interface WaitForRegistryOptions {
  timeoutMs?: number;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Load and validate the hub registry.
 * @param {string} [path]
 * @returns {{ dht: { port:number, bootstrap:string }, instances: Array<{id:string,port:number,url:string,storageDir:string}> }}
 * @throws if the file is missing, unreadable, invalid JSON, or malformed.
 */
export function loadRegistry(path: string = registryPath()): Registry {
  if (!existsSync(path)) {
    throw new Error(
      `justus e2e hub registry not found at ${path}. Did the hub boot? ` +
        `Run \`node scripts/e2e-hub.ts\` (or \`npm run test:e2e-p2p\`).`,
    );
  }
  let raw;
  try {
    raw = readFileSync(path, "utf8");
  } catch (e) {
    throw new Error(`justus e2e hub registry unreadable at ${path}: ${errorText(e)}`, { cause: e });
  }
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (e) {
    throw new Error(`justus e2e hub registry at ${path} is not valid JSON: ${errorText(e)}`, {
      cause: e,
    });
  }
  validateRegistry(data, { path });
  return data;
}

interface ValidateRegistryOptions {
  path: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function validateRegistry(
  data: unknown,
  options: ValidateRegistryOptions,
): asserts data is Registry {
  const { path } = options;
  if (!isRecord(data)) {
    throw new TypeError(`registry ${path} must be a JSON object`);
  }
  const { dht, instances } = data;
  const dhtValid =
    isRecord(dht) && typeof dht.bootstrap === "string" && typeof dht.port === "number";
  if (!dhtValid) {
    throw new TypeError(`registry ${path} missing dht.bootstrap (string) / dht.port (number)`);
  }
  if (!Array.isArray(instances) || instances.length === 0) {
    throw new TypeError(`registry ${path} must have a non-empty instances array`);
  }
  const entries: unknown[] = instances;
  for (const inst of entries) {
    const instanceValid =
      isRecord(inst) &&
      typeof inst.id === "string" &&
      typeof inst.url === "string" &&
      typeof inst.port === "number" &&
      typeof inst.storageDir === "string";
    if (!instanceValid) {
      throw new TypeError(`registry ${path} instance missing id/url/port/storageDir`);
    }
  }
}

interface ResolveInstanceOptions {
  index: number;
}

/**
 * Resolve an instance by 0-based index.
 * @param {{ instances: Array<*> }} registry
 * @param {ResolveInstanceOptions} options
 */
export function resolveInstance(registry: Registry, options: ResolveInstanceOptions): HubInstance {
  const { index } = options;
  if (!Number.isInteger(index) || index < 0 || index >= registry.instances.length) {
    throw new RangeError(
      `instance index ${index} out of range (have ${registry.instances.length} instances)`,
    );
  }
  return registry.instances[index];
}

/** Resolve an instance by its stable id (e.g. `tab-1`). */
export function resolveInstanceById(
  registry: Registry,
  options: ResolveInstanceByIdOptions,
): HubInstance {
  const { id } = options;
  const inst = registry.instances.find((i) => i.id === id);
  if (!inst) {
    throw new Error(`no instance with id ${id} in registry`);
  }
  return inst;
}

/**
 * Poll until the registry file exists AND parses/validates (so a half-written
 * file never fools the caller). Used by `globalSetup` to confirm the hub booted.
 * @param [path]
 * @param [timeoutMs]
 * @returns The validated registry.
 */
export async function waitForRegistry(
  path: string = registryPath(),
  options: WaitForRegistryOptions = {},
): Promise<Registry> {
  const { timeoutMs = 90_000 } = options;
  const deadline = Date.now() + timeoutMs;
  let lastErr;
  while (Date.now() < deadline) {
    if (existsSync(path)) {
      try {
        return loadRegistry(path);
      } catch (e) {
        // Present but not yet valid (mid-write) — keep waiting.
        lastErr = e;
      }
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  const reason = lastErr instanceof Error ? lastErr.message : "file never appeared";
  throw new Error(
    `justus e2e hub registry did not become ready at ${path} within ${timeoutMs}ms: ` + reason,
  );
}

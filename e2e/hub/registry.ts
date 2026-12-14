/**
 * Builds the JSON registry Playwright globalSetup reads to map each worker to
 * its own instance URL, port and storage dir. Pure data shaping.
 */

import { allocateInstancePorts } from "./ports.ts";

export interface RegistryInstance {
  id: string;
  port: number;
  url: string;
  storageDir: string;
}

export interface RegistryDht {
  port: number;
  bootstrap: string;
  [key: string]: unknown;
}

export interface Registry {
  dht: RegistryDht;
  instances: RegistryInstance[];
}

export interface BuildRegistryOptions {
  /** first instance port */
  basePort: number;
  /** number of instances (tabs) */
  count: number;
  /** parent dir for per-instance storage */
  storageRoot: string;
  /** DHT port (defaults to basePort - 1) */
  dhtPort?: number;
  /** extra DHT descriptor fields to merge */
  dht?: Record<string, unknown>;
  /**
   * ports that must be skipped in addition to the DHT port (e.g. ports a live
   * probe found already busy).
   */
  claimed?: Set<number> | number[];
}

export function buildRegistry(options: BuildRegistryOptions): Registry {
  const { basePort, count, storageRoot, dhtPort, dht = {}, claimed } = options;
  if (!Number.isInteger(count) || count < 1) {
    throw new RangeError(`count must be a positive integer, got ${count}`);
  }
  if (typeof storageRoot !== "string" || storageRoot.length === 0) {
    throw new TypeError("storageRoot must be a non-empty string");
  }

  const dhtPortResolved = dhtPort ?? basePort - 1;
  // The DHT port is always reserved, plus any ports a live probe found busy.
  const reserved = claimed instanceof Set ? claimed : new Set(claimed ?? []);
  const instancePorts = allocateInstancePorts({
    basePort,
    count,
    claimed: new Set([dhtPortResolved, ...reserved]),
  });

  const instances = instancePorts.map((port, i) => ({
    id: `tab-${i + 1}`,
    port,
    url: `http://127.0.0.1:${port}`,
    storageDir: `${storageRoot}/instance-${i + 1}`,
  }));

  return {
    dht: {
      port: dhtPortResolved,
      bootstrap: `http://127.0.0.1:${dhtPortResolved}`,
      ...dht,
    },
    instances,
  };
}

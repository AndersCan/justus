/**
 * Deterministic, collision-free port allocation for the e2e hub instances.
 * Pure: the caller does the live "is this port free" probe.
 */

const MAX_PORT = 65535;

interface AllocateInstancePortsOptions {
  /** first port to consider for instance 1 */
  basePort: number;
  /** how many instance ports to allocate */
  count: number;
  /** ports that must be skipped */
  claimed?: Set<number> | number[];
}

/**
 * @returns `count` strictly-ascending, collision-free ports
 */
export function allocateInstancePorts(options: AllocateInstancePortsOptions): number[] {
  const { basePort, count, claimed = new Set<number>() } = options;
  if (!Number.isInteger(basePort) || basePort < 1 || basePort > MAX_PORT) {
    throw new RangeError(`basePort must be a TCP port (1-${MAX_PORT}), got ${basePort}`);
  }
  if (!Number.isInteger(count) || count < 1) {
    throw new RangeError(`count must be a positive integer, got ${count}`);
  }
  const claimedSet = claimed instanceof Set ? claimed : new Set(claimed);

  const ports = [];
  let next = basePort;
  while (ports.length < count) {
    if (next > MAX_PORT) {
      throw new RangeError(
        `Ran out of ports allocating ${count} instances from base ${basePort} ` +
          `(claimed: ${[...claimedSet].join(", ") || "none"}).`,
      );
    }
    if (!claimedSet.has(next)) ports.push(next);
    next++;
  }

  // Guard rails: the loop above is simple, but never hand back a duplicate or
  // a port we were told to avoid.
  if (new Set(ports).size !== ports.length) {
    throw new Error("internal: port ring produced duplicate ports");
  }
  for (const p of ports) {
    if (claimedSet.has(p)) throw new Error(`internal: allocated a claimed port (${p})`);
  }
  return ports;
}
